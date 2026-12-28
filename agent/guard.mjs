// Checks on what the server or a page hands the agent before it touches this Mac with it: addresses, names, paths,
// files. Each one answers a finding of review report #1; kept apart from agent.mjs so they can be tested.
import crypto from 'node:crypto'
import { execFile } from 'node:child_process'
import dns from 'node:dns'
import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import { pipeline } from 'node:stream'
import path from 'node:path'
import zlib from 'node:zlib'
import { UPDATE_KEYS } from './keys.mjs'

/**
 * A one-time sign-in link for the headless browser (R1-M7): exactly the site's own origin and its QR sign-in path.
 * A prefix check let `https://site.example.attacker.test/…` and `https://site.example@attacker.test/` through, and
 * the agent key rides on the address's fragment.
 */
export function siteLogin(login, site) {
  try {
    const u = new URL(String(login))
    const s = new URL(String(site))
    return u.origin === s.origin && !u.username && !u.password && u.pathname.startsWith('/api/auth/qr/') && (u.protocol === 'https:' || u.hostname === 'localhost') ? u.href : null
  } catch {
    return null
  }
}

/**
 * The command line of the link's Chrome (헤드리스 연동 모드, REQ-F-798·REQ-F-833) before its first address. The
 * headless one and the visible sign-in window share one profile, so both get the same cookie store flags: a cookie
 * written under one key store cannot be read under the other. agent.json `chromeFlags` may leave out the two flags
 * that turn a browser check off: `localNetwork: false` drops --disable-features=LocalNetworkAccessChecks (the page
 * then needs Chrome's local network permission to reach 127.0.0.1), `mockKeychain: false` drops --use-mock-keychain
 * on macOS (cookies are then kept under the login keychain's key, which a headless Chrome cannot be asked for).
 */
export function chromeArgs(profile, { mac, headless, flags } = {}) {
  const f = flags && typeof flags === 'object' ? flags : {}
  const out = []
  if (headless) out.push('--headless=new')
  out.push(`--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check')
  if (f.localNetwork !== false) out.push('--disable-features=LocalNetworkAccessChecks')
  if (!mac) out.push('--password-store=basic')
  else if (f.mockKeychain !== false) out.push('--use-mock-keychain')
  if (headless) out.push('--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--mute-audio')
  return out
}

/**
 * The User-Agent the snapshot's headless Chrome sends (1.481): the one a windowed Chrome of this version sends.
 * Headless Chrome names itself "HeadlessChrome/<v>", and bot walls (coupang.com's Akamai) answer that name alone with
 * "Access Denied". `version` is `<chrome> --version` ("Google Chrome 156.0.8078.47"); '' when no version is in it.
 */
export function snapshotUserAgent(version, mac) {
  const major = /(\d+)\.\d+\.\d+/.exec(String(version ?? ''))?.[1]
  if (!major) return ''
  const os = mac ? 'Macintosh; Intel Mac OS X 10_15_7' : 'X11; Linux x86_64'
  return `Mozilla/5.0 (${os}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`
}

/** 스냅샷 (REQ-F-881): at most this many of the page's pictures, each this big, all of them this big, are read. */
export const SNAPSHOT_IMG_COUNT = 80
export const SNAPSHOT_IMG_ONE_MAX = 1024 * 1024
export const SNAPSHOT_IMG_ALL_MAX = 8 * 1024 * 1024

export const SNAPSHOT_IMG_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif']

/**
 * A picture bigger than this is not sent (1.525): only its size goes ({address: [width, height]}, SNAPSHOT_BIG_COUNT at
 * most), and the screen draws a grey box of that size in its place, so the page keeps its layout. 256 KiB keeps
 * icons, avatars, logos and most pictures in a page's text, and leaves out the photos and screenshots that made most
 * of a snapshot's weight (8 MB of pictures went to a phone for one page). A picture in a style is only left out: a
 * background takes no room of its own.
 */
export const SNAPSHOT_IMG_BIG = 256 * 1024
export const SNAPSHOT_BIG_COUNT = 200

/**
 * The width and height a picture's own bytes say (PNG, GIF, JPEG, WebP, AVIF), or null. Only the header is read: a
 * big picture's size is all a snapshot keeps of it (1.525).
 */
export function imageSize(buf) {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf ?? [])
  const ok = (w, h) => (Number.isInteger(w) && Number.isInteger(h) && w > 0 && h > 0 && w <= 100000 && h <= 100000 ? [w, h] : null)
  if (b.length >= 24 && b.readUInt32BE(0) === 0x89504e47 && b.toString('latin1', 12, 16) === 'IHDR') return ok(b.readUInt32BE(16), b.readUInt32BE(20))
  if (b.length >= 10 && /^GIF8[79]a$/.test(b.toString('latin1', 0, 6))) return ok(b.readUInt16LE(6), b.readUInt16LE(8))
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    // JPEG: the first start-of-frame marker (C0–CF but C4 DHT, C8 JPG, CC DAC) holds height then width.
    for (let i = 2; i + 9 < b.length; ) {
      if (b[i] !== 0xff) return null
      const m = b[i + 1]
      if (m === 0xff) {
        i++
        continue
      }
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
        i += 2
        continue
      }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return ok(b.readUInt16BE(i + 7), b.readUInt16BE(i + 5))
      i += 2 + b.readUInt16BE(i + 2)
    }
    return null
  }
  if (b.length >= 30 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') {
    const kind = b.toString('latin1', 12, 16)
    if (kind === 'VP8X') return ok(1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3))
    if (kind === 'VP8L' && b[20] === 0x2f) {
      const v = b.readUInt32LE(21)
      return ok(1 + (v & 0x3fff), 1 + ((v >> 14) & 0x3fff))
    }
    if (kind === 'VP8 ' && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) return ok(b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff)
    return null
  }
  if (b.length >= 12 && b.toString('latin1', 4, 8) === 'ftyp' && /avi[fs]/.test(b.toString('latin1', 8, Math.min(b.length, 64)))) {
    // AVIF: the first image spatial extents box (ispe): version/flags, then width and height.
    const at = b.indexOf('ispe', 0, 'latin1')
    if (at >= 4 && at + 16 <= b.length) return ok(b.readUInt32BE(at + 8), b.readUInt32BE(at + 12))
  }
  return null
}

/**
 * The addresses of a rendered page's pictures that the agent reads for its snapshot: the address the screen's reader
 * takes for each <img> (src; data-src when src is empty or data:; else srcset's first), resolved on the page's
 * address, http(s) of any site. All of them are read on the Mac (1.469): the server never learns which pictures a
 * page has (a signed-in page's pictures can say what is on it), and it cannot reach this Mac's localhost anyway.
 */
export function snapshotImageUrls(html, page) {
  const base = page instanceof URL ? page : new URL(String(page))
  const out = []
  const attr = (tag, name) => {
    const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag)
    return (m ? (m[1] ?? m[2] ?? m[3] ?? '') : '').trim()
  }
  for (const m of String(html).matchAll(/<img\b[^>]*>/gi)) {
    let src = attr(m[0], 'src')
    if (!src || src.startsWith('data:')) src = attr(m[0], 'data-src')
    if (!src) src = attr(m[0], 'srcset').split(/\s+/)[0] ?? ''
    if (!src || src.startsWith('data:')) continue
    let u
    try {
      u = new URL(src.replace(/&amp;/g, '&'), base)
    } catch {
      continue
    }
    if ((u.protocol !== 'http:' && u.protocol !== 'https:') || out.includes(u.href)) continue
    out.push(u.href)
    if (out.length >= SNAPSHOT_IMG_COUNT) break
  }
  return out
}

/**
 * 스냅샷의 원본 모양 (1.488): the page's style sheets are read on the Mac and go with the page, so the screen draws it
 * with nothing fetched from anywhere (the site's CSP lets a frame have inline styles and data: pictures only).
 * At most this many sheets, each this big, all of them this big; at most this many pictures named in them.
 */
export const SNAPSHOT_CSS_COUNT = 30
export const SNAPSHOT_CSS_ONE_MAX = 1024 * 1024
export const SNAPSHOT_CSS_ALL_MAX = 3 * 1024 * 1024
export const SNAPSHOT_CSS_IMG_COUNT = 30

/** The style sheets a page links (<link rel=stylesheet href>), resolved on its address, http(s), in page order. */
export function snapshotSheetUrls(html, page) {
  const base = page instanceof URL ? page : new URL(String(page))
  const out = []
  for (const m of String(html).matchAll(/<link\b[^>]*>/gi)) {
    const rel = /\srel\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(m[0])
    if (!rel || !/(^|\s)stylesheet(\s|$)/i.test(rel[1] ?? rel[2] ?? rel[3] ?? '')) continue
    const href = /\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(m[0])
    if (!href) continue
    let u
    try {
      u = new URL((href[1] ?? href[2] ?? href[3] ?? '').trim().replace(/&amp;/g, '&'), base)
    } catch {
      continue
    }
    if ((u.protocol !== 'http:' && u.protocol !== 'https:') || out.includes(u.href)) continue
    out.push(u.href)
    if (out.length >= SNAPSHOT_CSS_COUNT) break
  }
  return out
}

/**
 * A sheet made ready to travel: @font-face rules dropped (a frame cannot load fonts; the page falls back to the
 * device's), every url(...) resolved on the sheet's own address (the screen cannot know it later).
 */
export function cssReady(text, base) {
  const b = base instanceof URL ? base : new URL(String(base))
  return String(text)
    .replace(/@font-face\s*\{[^}]*\}/gi, '')
    .replace(/@import\s+(["'])([^"']*)\1/gi, (_, q, u) => `@import url("${u}")`)
    .replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"'\s]*))\s*\)/gi, (all, a, c, d) => {
      const raw = (a ?? c ?? d ?? '').trim()
      if (!raw || raw.startsWith('data:') || raw.startsWith('#')) return all
      try {
        return `url("${new URL(raw, b).href.replace(/"/g, '%22')}")`
      } catch {
        return all
      }
    })
}

/** The @import addresses of a sheet already made ready (absolute), in order. */
export function cssImports(text) {
  const out = []
  for (const m of String(text).matchAll(/@import\s+(?:url\(\s*"([^"]*)"\s*\)|"([^"]*)"|'([^']*)')[^;]*;/gi)) out.push(m[1] ?? m[2] ?? m[3])
  return out.filter((u) => /^https?:/i.test(u))
}

/** The http(s) pictures named by url(...) in sheets made ready, not fonts, at most SNAPSHOT_CSS_IMG_COUNT. */
export function cssImageUrls(texts) {
  const out = []
  for (const t of texts) {
    // @import names a sheet, not a picture.
    for (const m of String(t).replace(/@import[^;]*;/gi, '').matchAll(/url\("(https?:[^"]+)"\)/gi)) {
      if (/\.(woff2?|ttf|otf|eot)(\?|#|$)/i.test(m[1]) || out.includes(m[1])) continue
      out.push(m[1])
      if (out.length >= SNAPSHOT_CSS_IMG_COUNT) return out
    }
  }
  return out
}

/**
 * The phone-sized view both snapshot paths draw the page in (1.523): headless Chrome's --window-size and ego lite's
 * Emulation.setDeviceMetricsOverride. ego lite used to draw in the person's own window (1496 wide seen), and the
 * sheet then scaled a frame that wide down on a phone, which iOS Safari left blank.
 */
export const SNAPSHOT_VIEW_W = 412
export const SNAPSHOT_VIEW_H = 915
/** 데스크톱으로 보기 (REQ-F-922): a snapshot asked for wide is drawn in a laptop's window instead. */
export const SNAPSHOT_WIDE_W = 1280
export const SNAPSHOT_WIDE_H = 900

/** The marker in front of the one line an ego-browser snapshot script prints its result on. */
export const EGO_MARK = 'CB-SNAPSHOT '

/**
 * Whether the page has gone quiet, judged in the page (waitForFunction polls it): loaded, and no new resource for
 * EGO_QUIET_MS by the page's own performance record. Not ego's networkidle: a new task space's first page starts on
 * the new tab page, and its chrome://new-tab-page/ scripts stay "in flight" for ego after the page moves on, so
 * networkidle waited out the whole budget on every quiet page (8 s on example.com, seen 1.474).
 */
export const EGO_QUIET_MS = 500
export const EGO_QUIET = `() => {
  if (document.readyState !== "complete") return false
  const rs = performance.getEntriesByType("resource")
  const now = performance.now()
  const q = (window.__cbQuiet ||= { n: -1, at: now })
  if (rs.length !== q.n) { q.n = rs.length; q.at = now; return false }
  const last = rs.reduce((m, r) => Math.max(m, r.responseEnd || 0), 0)
  return now - q.at >= ${EGO_QUIET_MS} && now - last >= ${EGO_QUIET_MS}
}`

/** How many of a page's links are asked about their click handlers (one CDP call each). */
export const SNAPSHOT_JS_CLICK_MAX = 1500
/** How long the asking may take in all: the links past it go unmarked. */
export const SNAPSHOT_JS_CLICK_MS = 3000
/** The events whose handler on a link makes it the page's own route, not a plain link. */
export const JS_CLICK_EVENTS = ['click', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'touchstart', 'touchend']
/**
 * In the ego script: marks every <a href>/<area href> (SNAPSHOT_JS_CLICK_MAX at most, SNAPSHOT_JS_CLICK_MS in all) that has a handler of
 * JS_CLICK_EVENTS on itself with data-cb-js-click, through CDP on the page's own objects. Errors go up (the snapshot
 * goes on unmarked).
 */
export const EGO_MARK_JS_CLICKS = `async (page) => {
  const list = await page.cdp("Runtime.evaluate", { expression: "Array.from(document.querySelectorAll('a[href], area[href]')).slice(0, ${SNAPSHOT_JS_CLICK_MAX})", objectGroup: "cb-js-click" })
  const id = list && list.result && list.result.objectId
  if (!id) return 0
  const props = await page.cdp("Runtime.getProperties", { objectId: id, ownProperties: true })
  let n = 0
  const until = Date.now() + ${SNAPSHOT_JS_CLICK_MS}
  for (const p of (props && props.result) || []) {
    if (Date.now() > until) break
    if (!/^\\d+$/.test(p.name) || !p.value || !p.value.objectId) continue
    const ls = await page.cdp("DOMDebugger.getEventListeners", { objectId: p.value.objectId, depth: 0 })
    if (!((ls && ls.listeners) || []).some((l) => ${JSON.stringify(JS_CLICK_EVENTS)}.includes(l.type))) continue
    await page.cdp("Runtime.callFunctionOn", { objectId: p.value.objectId, functionDeclaration: "function () { this.setAttribute('data-cb-js-click', '') }" })
    n++
  }
  try { await page.cdp("Runtime.releaseObjectGroup", { objectGroup: "cb-js-click" }) } catch {}
  return n
}`

/**
 * The script `ego-browser nodejs` runs for a snapshot (stdin): a task space of its own name, its page set to the
 * SNAPSHOT_VIEW_W × SNAPSHOT_VIEW_H view before the address is opened (ego has no viewport call, so raw CDP; mobile:
 * false lays out exactly that wide as Chrome's --window-size does; a failure goes on and is told as viewError), a wait
 * for the page to go quiet (EGO_QUIET, budgetMs at most), then in the page the rendered DOM and the page's
 * own-origin pictures fetched with its cookies (credentials: include) as data: addresses. The task space is always
 * finished with nothing kept. Values go into the script as JSON: the script gets no environment from here.
 */
export function egoSnapshotScript({ name, url, budgetMs, gotoMs, guard = { on: false, allow: [] }, own = [], view = { w: SNAPSHOT_VIEW_W, h: SNAPSHOT_VIEW_H } }) {
  const vw = Number.isInteger(view?.w) && view.w > 0 && view.w <= 4000 ? view.w : SNAPSHOT_VIEW_W
  const vh = Number.isInteger(view?.h) && view.h > 0 && view.h <= 4000 ? view.h : SNAPSHOT_VIEW_H
  const opts = { count: SNAPSHOT_IMG_COUNT, one: SNAPSHOT_IMG_ONE_MAX, big: SNAPSHOT_IMG_BIG, bigCount: SNAPSHOT_BIG_COUNT, all: SNAPSHOT_IMG_ALL_MAX, types: SNAPSHOT_IMG_TYPES, cssAll: SNAPSHOT_CSS_ALL_MAX }
  const inPage = `async (o) => {
  const pick = (img) => {
    let s = img.getAttribute("src") || ""
    if (!s || s.startsWith("data:")) s = img.getAttribute("data-src") || ""
    if (!s) s = (img.getAttribute("srcset") || "").trim().split(/\\s+/)[0] || ""
    return s.startsWith("data:") ? "" : s
  }
  const images = {}
  // A picture over o.big goes as its size alone (1.525), the size it has in the page.
  const big = {}
  let total = 0, n = 0, nb = 0
  for (const img of Array.from(document.images)) {
    if (n >= o.count) break
    const s = pick(img)
    if (!s) continue
    let u
    try { u = new URL(s, location.href) } catch { continue }
    if (u.origin !== location.origin || images[u.href] || big[u.href]) continue
    n++
    try {
      const r = await fetch(u.href, { credentials: "include" })
      const b = await r.blob()
      if (r.ok && o.types.includes(b.type) && b.size > o.big) {
        if (nb < o.bigCount && img.naturalWidth > 0 && img.naturalHeight > 0) { big[u.href] = [img.naturalWidth, img.naturalHeight]; nb++ }
        continue
      }
      if (!r.ok || !o.types.includes(b.type) || b.size > o.one || total + b.size > o.all) continue
      total += b.size
      images[u.href] = await new Promise((res, rej) => { const f = new FileReader(); f.onload = () => res(f.result); f.onerror = rej; f.readAsDataURL(b) })
    } catch {}
  }
  // The page's styles (1.488): sheets this page may read go as text by address; a <style> filled by script
  // (CSS-in-JS, insertRule) has no text of its own, so its rules are written into it before the DOM is read.
  const css = {}
  let cssTotal = 0
  for (const sh of Array.from(document.styleSheets)) {
    let text = ""
    try { text = Array.from(sh.cssRules).map((r) => r.cssText).join("\\n") } catch { continue }
    if (sh.href) {
      if (css[sh.href] === undefined && cssTotal + text.length <= o.cssAll) { css[sh.href] = text; cssTotal += text.length }
    } else if (sh.ownerNode && sh.ownerNode.tagName === "STYLE" && !sh.ownerNode.textContent.trim() && cssTotal + text.length <= o.cssAll) {
      sh.ownerNode.textContent = text
      cssTotal += text.length
    }
  }
  const dt = document.doctype ? "<!DOCTYPE " + document.doctype.name + ">" : ""
  return { url: location.href, html: dt + document.documentElement.outerHTML, images, big, css, width: document.documentElement.scrollWidth }
}`
  return `const markJsClicks = ${EGO_MARK_JS_CLICKS}
${egoGuardScript(guard, own)}
const task = await taskSpace(${JSON.stringify(name)})
let out
let viewError = ""
let stop = null
try {
  const page = task.page("p1")
  try { await page.cdp("Emulation.setDeviceMetricsOverride", { width: ${vw}, height: ${vh}, deviceScaleFactor: 0, mobile: false }) } catch (e) { viewError = String(e?.message ?? e).slice(0, 200) }
  const held = await guardPages(page)
  stop = held.stop
  try {
    // Not page.goto: ego answers page.events() only after a goto ends, and the goto waits for the request held here.
    await held.open(${JSON.stringify(url)}, ${Number(gotoMs)})
  } catch (e) {
    // The page itself was turned away (a redirect to this Mac's network): say so, not the browser's error.
    if (refused.why) out = { refused: refused.why }
    else throw e
  }
  if (!out) {
    // Not page.waitForFunction (it would hold page.events()): no new request for EGO_QUIET_MS, judged meanwhile.
    await held.quiet(${EGO_QUIET_MS}, ${Number(budgetMs)})
    await held.narrow()
    // Links the page's scripts handle themselves (1.526): a click handler on the <a>/<area> itself (CDP
    // DOMDebugger.getEventListeners) marks it data-cb-js-click, and the sheet leaves it as it was (a route of the page's
    // own, not a page of its own). A handler delegated to the document is not the link's: its href is where it goes.
    try { await markJsClicks(page) } catch {}
    out = await page.evaluate(${inPage}, ${JSON.stringify(opts)})
    if (viewError && out) out.viewError = viewError
    if (out && refused.n) out.refusedCount = refused.n
  }
} finally {
  if (stop) { try { await stop() } catch {} }
  await task.finish({ keep: [] })
}
console.log(${JSON.stringify(EGO_MARK)} + JSON.stringify(out))
`
}

/**
 * The big pictures' sizes as they go out (1.525): http(s) addresses to [width, height], whole numbers 1–100000,
 * SNAPSHOT_BIG_COUNT at most; anything else is left out.
 */
export function bigSizes(x) {
  const out = {}
  if (!x || typeof x !== 'object' || Array.isArray(x)) return out
  let n = 0
  for (const [k, v] of Object.entries(x)) {
    if (n >= SNAPSHOT_BIG_COUNT) break
    if (!/^https?:\/\//i.test(k) || k.length > 4096 || !Array.isArray(v) || v.length !== 2) continue
    if (!v.every((d) => Number.isInteger(d) && d > 0 && d <= 100000)) continue
    out[k] = [v[0], v[1]]
    n++
  }
  return out
}

/** The result line of an ego-browser snapshot script's output, or null. */
export function egoSnapshotResult(stdout) {
  const line = String(stdout)
    .split('\n')
    .reverse()
    .find((l) => l.startsWith(EGO_MARK))
  if (!line) return null
  try {
    const v = JSON.parse(line.slice(EGO_MARK.length))
    if (!v || typeof v !== 'object') return null
    const obj = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : {})
    const width = Number.isFinite(v.width) && v.width > 0 ? Math.round(v.width) : 0
    if (typeof v.refused === 'string' && v.refused) return { refused: v.refused.slice(0, 200) }
    if (!v || typeof v.html !== 'string' || typeof v.url !== 'string') return null
    const r = { url: v.url, html: v.html, images: obj(v.images), big: bigSizes(v.big), css: obj(v.css), width }
    if (Number.isInteger(v.refusedCount) && v.refusedCount > 0) r.refusedCount = v.refusedCount
    if (typeof v.viewError === 'string' && v.viewError) r.viewError = v.viewError.slice(0, 200)
    return r
  } catch {
    return null
  }
}

/** A folder name inside a session's folder that a move may create (R1-L7): one plain name, never `.` or `..`. */
export const safeDirName = (s) => typeof s === 'string' && /^[A-Za-z0-9._-]{1,200}$/.test(s) && s !== '.' && s !== '..'

/** A session or conversation id as it goes into a file name (R1-L7): the server's own id shape, no path in it. */
export const safeConvId = (s) => typeof s === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(s)

/** Whether file (after symlinks) is one of roots or inside one (R1-L8). False when it does not exist. */
export function insideAny(file, roots) {
  let real
  try {
    real = fs.realpathSync(file)
  } catch {
    return false
  }
  return roots.some((r) => {
    let root
    try {
      root = fs.realpathSync(r)
    } catch {
      return false
    }
    return real === root || real.startsWith(root.endsWith('/') ? root : `${root}/`)
  })
}

/**
 * Why the folder a delegated session worked in may not be deleted when it closes (REQ-F-760, 1.390), or '' when it
 * may. rec is what `new` recorded for that sid when it made the folder: { dir, base } (both real paths then). The
 * folder must still be that very one, a real folder (no link anywhere on its path), strictly inside the base and
 * never the home folder, the base itself or `/`.
 */
export function madeDirWhy(rec, cwd, home) {
  if (!rec || typeof rec.dir !== 'string' || typeof rec.base !== 'string' || !rec.dir || !rec.base) return '이 세션이 만든 폴더로 기록돼 있지 않아요'
  if (!path.isAbsolute(rec.dir) || !path.isAbsolute(rec.base)) return '경로가 올바르지 않아요'
  if (typeof cwd === 'string' && cwd && path.resolve(cwd) !== rec.dir) return '세션 폴더가 기록과 달라요'
  let st
  try {
    st = fs.lstatSync(rec.dir)
  } catch {
    return '폴더가 이미 없어요'
  }
  if (st.isSymbolicLink()) return '심볼릭 링크예요'
  if (!st.isDirectory()) return '폴더가 아니에요'
  let real, base, h
  try {
    real = fs.realpathSync(rec.dir)
    base = fs.realpathSync(rec.base)
  } catch {
    return '경로를 확인하지 못했어요'
  }
  try {
    h = fs.realpathSync(home)
  } catch {
    h = path.resolve(home)
  }
  if (real !== rec.dir) return '경로에 링크가 있어요'
  if (real === '/' || real === h || real === base) return '홈이나 기본 폴더 자체는 지우지 않아요'
  if (base === '/' || !real.startsWith(`${base}/`)) return '기본 폴더 밖이에요'
  return ''
}

/**
 * A plain file's text, up to max bytes (R1-L9). A symlink counts only when root is given and the link ends inside
 * it (CLAUDE.md pointing at the folder's own AGENTS.md); one that leads out of the folder, anything not a file, or
 * one too big is null.
 */
export function readPlain(p, max, root) {
  try {
    if (fs.lstatSync(p).isSymbolicLink() && !(root && insideAny(p, [root]))) return null
    const st = fs.statSync(p)
    if (!st.isFile() || st.size > max) return null
    return fs.readFileSync(p, 'utf8')
  } catch {
    return null
  }
}

/** Writes text to p, never through a symlink there (R1-L9): a link in its place throws (ELOOP). */
export function writePlain(p, content) {
  const fd = fs.openSync(p, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC | fs.constants.O_NOFOLLOW, 0o644)
  try {
    fs.writeFileSync(fd, content)
  } finally {
    fs.closeSync(fd)
  }
}

/** git options for every git the agent runs by itself (R1-L10): a folder's own config must not run a program. */
export const GIT_SAFE = ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null']

/**
 * Who may sign an agent update (R1-I1): ed25519 public keys, in keys.mjs (1.292), which is itself a signed agent file.
 * The private keys are on the signer's Mac only, never on the server: a server or a page of the site that is broken
 * into cannot make this agent run code it was not given by the signer.
 */
export { UPDATE_KEYS }
/** What is signed for a build (the fingerprint of the agent's files, as AGENT_BUILD). */
export const signedText = (build) => `claude-bridge-agent-build:${build}`

/** Whether sig (base64) is one of UPDATE_KEYS' signature of build. */
export function buildSigned(build, sig, keys = UPDATE_KEYS) {
  if (typeof build !== 'string' || typeof sig !== 'string' || !sig) return false
  const bytes = Buffer.from(sig, 'base64')
  return keys.some((k) => {
    try {
      return crypto.verify(null, Buffer.from(signedText(build)), crypto.createPublicKey({ key: Buffer.from(k, 'base64'), format: 'der', type: 'spki' }), bytes)
    } catch {
      return false
    }
  })
}

/**
 * What the maintainer signs from 1.165 (R5-H1, R5-M1, R5-L1): every file's name, length and full SHA-256, in the
 * order they are sent, after a number that only grows. The 12-letter build (48 bits of SHA-1 over the contents run
 * together) could be matched by other code with enough tries, and said nothing of which content is which file.
 */
export function manifestOf(files, seq) {
  // A name with a NUL or a newline could make two different lists read the same (R7-I1): only plain file names.
  for (const name of Object.keys(files)) if (!/^[a-z]+\.mjs$/.test(name)) throw new Error(`에이전트 파일 이름이 아닙니다: ${JSON.stringify(name)}`)
  const lines = Object.entries(files).map(([name, text]) => `${name}\0${Buffer.byteLength(text)}\0${crypto.createHash('sha256').update(text).digest('hex')}`)
  return `claude-bridge-agent-manifest\nseq:${seq}\n${lines.join('\n')}\n`
}

/** Whether msig (base64) is one of UPDATE_KEYS' signature of these files' manifest under seq. */
export function manifestSigned(files, seq, msig, keys = UPDATE_KEYS) {
  if (!files || typeof files !== 'object' || !Number.isSafeInteger(seq) || seq < 1 || typeof msig !== 'string' || !msig) return false
  let text
  try {
    text = Buffer.from(manifestOf(files, seq))
  } catch {
    return false
  }
  const bytes = Buffer.from(msig, 'base64')
  return keys.some((k) => {
    try {
      return crypto.verify(null, text, crypto.createPublicKey({ key: Buffer.from(k, 'base64'), format: 'der', type: 'spki' }), bytes)
    } catch {
      return false
    }
  })
}

/**
 * Whether a command throws away changes not committed (REQ-F-759, 1.375): `git clean` with a force flag, a
 * `git checkout` of paths (`-- …`, `.`) or forced, and a `git restore` of the working tree (one with only
 * `--staged`/`-S` just unstages and keeps the changes).
 */
function discardsWork(c) {
  for (const part of c.split(/[;&|\n]/)) {
    // The subcommand right after git and its own options (-C dir, -c k=v, --no-pager, and the ones whose value may
    // follow after a space: --git-dir dir, --work-tree dir, …, 1.381): a word in a commit message is not one.
    const m = /(?:^|[\s(`'"/])git((?:\s+-[Cc]\s+\S+|\s+--(?:git-dir|work-tree|namespace|super-prefix|config-env)\s+\S+|\s+--?[\w-]+(?:=\S+)?)*)\s+([\w-]+)(.*)$/.exec(part)
    if (!m) continue
    const [, , sub, rest] = m
    if (sub === 'clean' && /\s(-[a-zA-Z]*f[a-zA-Z]*|--force)\b/.test(rest)) return true
    if (sub === 'checkout' && /\s--(\s|$)|\s\.(\s|$)|\s(-f|--force)\b/.test(rest)) return true
    if (sub === 'restore' && !(/\s(--staged|-S)\b/.test(rest) && !/\s(--worktree|-W)\b/.test(rest))) return true
  }
  return false
}

/**
 * What a call to the virtual screen (REQ-F-935) starts or types, to be judged as the shell command it may be: a
 * program started there runs as the person, and a terminal opened there runs what is typed. null for other calls.
 * All that one call types is one text, keys that write (enter, space, a letter) included, so a command split over
 * several actions is read whole. What else comes between (a click, an arrow) may or may not start a new place to
 * type: read both ways, the two one after the other.
 */
export function screenWords(tool) {
  const input = tool?.input ?? {}
  if (tool?.name === 'mcp__bridge_screen__open') return [input.command ?? []].flat().map(String).join(' ')
  if (tool?.name !== 'mcp__bridge_screen__act') return null
  const read = (between) => {
    let out = ''
    for (const a of [input.actions ?? []].flat()) {
      if (a?.kind === 'type') out += String(a.text ?? '')
      else if (a?.kind === 'key') {
        const raw = String(a.key ?? '')
        const k = raw.toLowerCase().replace(/^shift\+(?=.)/, '')
        if (['backspace', '\b', 'ctrl+h'].includes(k)) out = [...out].slice(0, -1).join('')
        else if (['enter', 'return', '\n', '\r', 'ctrl+j', 'ctrl+m'].includes(k)) out += '\n'
        else if (['space', ' ', 'tab', '\t'].includes(k)) out += ' '
        else if ([...k].length === 1) out += k === raw.toLowerCase() ? k : k.toUpperCase()
        else if (/^num\d$/.test(k)) out += k[3]
        else out += between
      } else if (a?.kind !== 'wait' && a?.kind !== 'move') out += between
    }
    return out
  }
  const joined = read('')
  const apart = read('\n')
  return joined === apart ? joined : `${joined}\n${apart}`
}

/**
 * A tool call that reaches what only the person at this Mac's terminal may do (REQ-S-098): the trust and local
 * screen files (pairing confirmations, sign-in tickets) or the agent's own `trust`/`local` commands. Asked even
 * under 전부 허용 that asks nothing (allowAll): a session told to by what it read must not sign itself in.
 */
export function bridgeSelfCall(tool) {
  const onScreen = screenWords(tool)
  if (onScreen !== null) return bridgeSelfCall({ name: 'Bash', input: { command: onScreen } })
  const name = String(tool?.name ?? '')
  const input = tool?.input ?? {}
  const files = /\.claude-bridge\/(trust|localui|desk)\b/
  if (name === 'Bash') {
    const c = String(input.command ?? '')
    if (files.test(c) || /\bagent\.mjs['"]?\s+(local|trust|screen)\b/.test(c)) return '맥 터미널 전용 동작(짝짓기·로컬 화면)'
    return null
  }
  const file = String(input.file_path ?? input.notebook_path ?? input.path ?? '')
  return file && files.test(file) ? '맥 터미널 전용 동작(짝짓기·로컬 화면)' : null
}

/**
 * What 전부 허용 still asks the person about (REQ-F-759): a tool call that deletes outside the session's folder,
 * rewrites git history on a remote or throws away work, runs as root, reads this Mac's secrets, or changes Claude
 * Code's own settings or what macOS starts at login. Returns why in a few words, or null. A command is only read
 * as written: what a script it runs does inside is not seen.
 */
/** riskyCall's answer for a sudo it read in the command; /askpass hands the kept password only to these (1.411). */
export const SUDO_WHY = '관리자 권한(sudo)'
/** Files a shell reads at every start: one line added there runs in every later terminal and session (1.411). */
const SHELL_RC = String.raw`\.(zshrc|zshenv|zprofile|zlogin|bashrc|bash_profile|bash_login|profile)\b`
export function riskyCall(tool, { cwd = '', home = '' } = {}) {
  const own = bridgeSelfCall(tool)
  if (own) return own
  const onScreen = screenWords(tool)
  if (onScreen !== null) return riskyCall({ name: 'Bash', input: { command: onScreen } }, { cwd, home })
  const name = String(tool?.name ?? '')
  const input = tool?.input ?? {}
  const secret = /(^|[\s'"=:/])(~|\$HOME|\$\{HOME\})?\/?\.ssh(\/|\b)|\.claude-bridge-signing\b|\.claude-bridge\/(agent\.json|hook\.header|openai\.key|browser)\b|(^|[\s'"=/])\.env(?!\.(example|sample|template|dist)\b)(\.[\w.-]+)?(?=$|[\s'";|&)])|\bsecurity\s+(find-generic-password|find-internet-password|dump-keychain|export)\b|Library\/Keychains/
  const settings = /\.claude\/(settings(\.local)?\.json|hooks\b)|Library\/LaunchAgents|Library\/LaunchDaemons|\blaunchctl\s+(load|bootstrap|enable|submit)\b/
  if (name === 'Bash') {
    const c = String(input.command ?? '')
    // sudo as a word of its own, also inside quotes (`bash -c 'sudo …'`), backticks, by path (`/usr/bin/sudo`) or
    // escaped (`\sudo`): with the admin password open (REQ-F-764) each of these runs as root without asking (1.338).
    if (/(^|[\s;&|(`'"/\\])sudo($|[\s'"`;&|)])/.test(c)) return SUDO_WHY
    // Short flags run together (`-fu`), a mirror push, and a push that deletes a remote branch (`--delete`, `-d`,
    // `:<ref>`, `--prune`) rewrite the remote as much as `-f` does (1.338).
    if (/\bgit\b[^;&|\n]*\spush\b[^;&|\n]*(\s(--force(-with-lease|-if-includes)?|--mirror|--delete|--prune|-[a-zA-Z]*[fd][a-zA-Z]*)\b|\s\+[\w./-]+|\s:[\w./-]+)/.test(c)) return 'git 강제 push'
    if (/\bgit\b[^;&|\n]*\sreset\b[^;&|\n]*\s--hard\b/.test(c)) return 'git reset --hard'
    if (discardsWork(c)) return '작업 버리기(git clean·checkout·restore)'
    // In the session's folder too: removesOutside only sees rm, and a find that deletes picks its files by a pattern.
    if (/\bfind\b[^;&|\n]*\s(-delete\b|-exec(dir)?\s+(\S*\/)?rm\b)/.test(c)) return '파일 일괄 삭제(find)'
    if (secret.test(c)) return '비밀 파일'
    if (settings.test(c)) return 'Claude 설정·로그인 항목 바꾸기'
    // Written to, not read: a redirect, tee, sed -i, or a copy, move or link whose last word (the target) it is.
    const rcWrite = new RegExp(String.raw`(>>?\s*|\b(tee|sed\s+-i)\b[^;&|\n]*\s)['"]?(\S*/)?` + SHELL_RC)
    const rcTarget = new RegExp(String.raw`\b(cp|mv|ln|install)\b[^;&|\n]*\s['"]?(\S*/)?` + SHELL_RC + String.raw`['"]?\s*($|[;&|\n])`)
    if (rcWrite.test(c) || rcTarget.test(c)) return '셸 시작 파일 바꾸기'
    if (removesOutside(c, cwd, home)) return '세션 폴더 밖 삭제'
    return null
  }
  const file = String(input.file_path ?? input.notebook_path ?? input.path ?? '')
  if (!file) return null
  if (secret.test(file)) return '비밀 파일'
  if (/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(name) && settings.test(file)) return 'Claude 설정·로그인 항목 바꾸기'
  if (/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(name) && new RegExp(String.raw`(^|/)` + SHELL_RC + '$').test(file)) return '셸 시작 파일 바꾸기'
  return null
}

/**
 * 관리자 권한 (REQ-F-764). The admin password typed on the web is kept in the agent's memory this long (one hour, the
 * operator's choice in 1.579: five minutes meant typing it again in the middle of longer root work), and never written
 * anywhere.
 */
export const SUDO_WINDOW_MS = 3_600_000
const shq1 = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`
/**
 * The `sudo` a bridge session finds first on its PATH. Without a terminal, sudo asks a helper for the password only
 * when told to (-A), so this adds it. One that reads the password itself (-S) or must not ask (-n) goes as written.
 */
export function sudoWrapper(askpass) {
  return `#!/bin/sh
# claude-bridge: sudo in a bridge session asks the person on the web for the password (REQ-F-764).
for a in "$@"; do
  case "$a" in
    --) break ;;
    --stdin|--non-interactive) pass=1; break ;;
    --*) ;;
    -*S*|-*n*) pass=1; break ;;
    -*) ;;
    *) break ;;
  esac
done
if [ -n "$pass" ]; then
  /usr/bin/sudo "$@"
  code=$?
  [ "$code" = 1 ] && echo "claude-bridge: sudo -S / -n skip the password window on the bridge page. Run plain sudo <command> instead; the page asks the person for the password. Do not ask for it in the chat." >&2
  exit "$code"
fi
SUDO_ASKPASS=${shq1(askpass)} exec /usr/bin/sudo -A "$@"
`
}
/** sudo's helper: prints the password this Mac's agent hands out, or fails (nothing printed) when there is none. */
export function askpassScript(header) {
  return `#!/bin/sh
# claude-bridge: sudo's password, from this Mac's agent (it asks the person on the web; kept 1 hour).
[ -n "$CB_HOOK" ] || exit 1
exec /usr/bin/curl -sf -m 130 -X POST -H @${shq1(header)} --data-binary "$1" "$(printf %s "$CB_HOOK" | sed 's|/hook?|/askpass?|')"
`
}
/** At most this much of what a root command printed is kept: its end, where the result usually is. */
export function tailOf(text, max = 20_000) {
  const t = String(text ?? '')
  return t.length > max ? `…(앞 ${t.length - max}자 생략)\n${t.slice(-max)}` : t
}

/**
 * The systemd user unit that runs the agent as a service on Linux, the counterpart of the launchd plist on macOS.
 * Every value is quoted for systemd: `%` is a specifier and `$` a variable to it, and a line break would start a
 * directive of its own, so a path or PATH entry with one is refused rather than written.
 * KillMode=process: a restart (an update, the site's "restart") ends the agent only. The terminal server and the
 * headless browser it started are in the same cgroup and must outlive it, as they do under launchd.
 * @param {{ node: string, self: string, home: string, log: string, env: Record<string, string> }} o
 */
export function systemdUnit({ node, self, home, log, env }) {
  const plain = (s) => {
    if (/[\r\n]/.test(String(s))) throw new Error('줄바꿈이 든 값은 systemd 유닛에 쓸 수 없습니다')
    return String(s).replace(/%/g, '%%')
  }
  const q = (s) => `"${plain(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
  const arg = (s) => q(s).replace(/\$/g, '$$$$')
  return `[Unit]
Description=Agent Bridge agent
After=network-online.target

[Service]
Type=simple
ExecStart=${arg(node)} ${arg(self)} --service
WorkingDirectory=${plain(home)}
${Object.entries(env)
  .map(([k, v]) => {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) throw new Error(`환경 변수 이름이 맞지 않습니다: ${k}`)
    return `Environment=${q(`${k}=${v}`)}`
  })
  .join('\n')}
Restart=always
RestartSec=10
KillMode=process
StandardOutput=append:${plain(log)}
StandardError=append:${plain(log)}

[Install]
WantedBy=default.target
`
}

/**
 * A retired agent key, kept only as this print: a tab that comes back with it is a browser of this Mac that was
 * closed while the key changed, and is never told the new key (the key changed so that the old one opens nothing).
 */
export const keyPrint = (key) => crypto.createHash('sha256').update(String(key)).digest('hex').slice(0, 32)
/** At most this many retired keys are remembered. */
export const RETIRED_KEYS_MAX = 5
/** The prints to keep after retiring `key`: newest first, no repeats, at most RETIRED_KEYS_MAX. */
export function retireKey(prints, key) {
  if (!key) return prints ?? []
  const p = keyPrint(key)
  return [p, ...(prints ?? []).filter((x) => x !== p)].slice(0, RETIRED_KEYS_MAX)
}
/**
 * Which app on this Mac a request's User-Agent came from, as a bundle id for `open -b`, so the link page opens in the
 * browser that holds the old key. null for the agent's own headless browser and for what cannot be told apart.
 */
/** CPU in use between two `os.cpus()` readings, 0–100, or null without a first reading (1.322, REQ-F-800). */
export function cpuBusy(prev, cur) {
  if (!Array.isArray(prev) || !Array.isArray(cur) || prev.length !== cur.length) return null
  let idle = 0
  let total = 0
  cur.forEach((c, i) => {
    const p = prev[i]?.times ?? {}
    const t = c?.times ?? {}
    const d = (k) => Math.max(0, (t[k] ?? 0) - (p[k] ?? 0))
    idle += d('idle')
    total += d('user') + d('nice') + d('sys') + d('irq') + d('idle')
  })
  return total > 0 ? Math.round((1000 * (total - idle)) / total) / 10 : null
}

/**
 * Memory in use on a Mac from `vm_stat`, as Activity Monitor counts it: app memory (anonymous less purgeable), wired
 * and compressed. `os.freemem()` there counts only free pages, so a Mac using its spare memory as cache looks full.
 */
export function macMemUsed(text) {
  const page = Number(/page size of (\d+) bytes/.exec(text)?.[1])
  const n = (label) => Number(new RegExp(`^${label}:\\s+(\\d+)`, 'm').exec(text)?.[1])
  const used = n('Anonymous pages') - n('Pages purgeable') + n('Pages wired down') + n('Pages occupied by compressor')
  return Number.isFinite(page) && Number.isFinite(used) && used >= 0 ? used * page : null
}

/** Memory in use on Linux: MemTotal less MemAvailable from /proc/meminfo (bytes), or null. */
export function linuxMemUsed(text) {
  const kb = (label) => Number(new RegExp(`^${label}:\\s+(\\d+) kB`, 'm').exec(text)?.[1])
  const used = kb('MemTotal') - kb('MemAvailable')
  return Number.isFinite(used) && used >= 0 ? used * 1024 : null
}

/** At or under this charge, off power, a battery shows as low (REQ-F-806). */
export const BATTERY_LOW_PCT = 20

/**
 * A Mac's battery from `pmset -g batt`, with wear from `ioreg -rn AppleSmartBattery` when given (REQ-F-806):
 * { present, ac, pct, state, remain (minutes), cycles, health (% of design capacity) }, or { present: false, ac } on a
 * Mac with no battery (a Mac mini prints only its power source). null when pmset said nothing readable.
 */
export function macBattery(pmset, ioreg = '') {
  const src = /Now drawing from '([^']+)'/.exec(String(pmset))?.[1]
  if (!src) return null
  const ac = src !== 'Battery Power'
  const m = /InternalBattery[^\n]*?\s(\d{1,3})%;\s*([^;\n]+?)\s*;\s*(?:(\d+):(\d\d) remaining)?/.exec(String(pmset))
  if (!m) return { present: false, ac }
  const word = m[2].toLowerCase()
  const state = word === 'charged' ? 'full' : /^(charging|finishing charge)$/.test(word) ? 'charging' : word === 'discharging' ? 'discharging' : ac ? 'idle' : 'discharging'
  const remain = m[3] != null ? Number(m[3]) * 60 + Number(m[4]) : null
  const n = (key) => Number(new RegExp(`"${key}" = (\\d+)`).exec(String(ioreg))?.[1])
  const cycles = n('CycleCount')
  const health = n('AppleRawMaxCapacity') / n('DesignCapacity')
  return { present: true, ac, pct: Math.min(100, Number(m[1])), state, remain: remain > 0 && state !== 'full' ? remain : null, cycles: Number.isFinite(cycles) ? cycles : null, health: health > 0 && Number.isFinite(health) ? Math.round(100 * health) : null }
}

/**
 * A Linux machine's battery from /sys/class/power_supply (REQ-F-806): `supplies` is one { file: text } per entry
 * (type, online, capacity, status, cycle_count, energy_* or charge_*, power_now or current_now). Without a battery
 * it runs off the mains, so { present: false, ac: true }.
 */
export function linuxBattery(supplies) {
  const v = (s, k) => String(s?.[k] ?? '').trim()
  const num = (s, k) => (v(s, k) === '' ? NaN : Number(v(s, k)))
  const bat = supplies.find((s) => v(s, 'type') === 'Battery' && v(s, 'present') !== '0')
  const mains = supplies.filter((s) => v(s, 'type') === 'Mains' || v(s, 'type') === 'USB')
  if (!bat) return { present: false, ac: true }
  const status = v(bat, 'status')
  const ac = mains.length ? mains.some((s) => v(s, 'online') === '1') : status !== 'Discharging'
  const state = status === 'Full' ? 'full' : status === 'Charging' ? 'charging' : status === 'Discharging' ? 'discharging' : ac ? 'idle' : 'discharging'
  const [now, full, design, rate] = Number.isFinite(num(bat, 'energy_now'))
    ? [num(bat, 'energy_now'), num(bat, 'energy_full'), num(bat, 'energy_full_design'), num(bat, 'power_now')]
    : [num(bat, 'charge_now'), num(bat, 'charge_full'), num(bat, 'charge_full_design'), num(bat, 'current_now')]
  const hours = rate > 0 ? (state === 'discharging' ? now / rate : state === 'charging' ? (full - now) / rate : NaN) : NaN
  const pct = Number.isFinite(num(bat, 'capacity')) ? num(bat, 'capacity') : full > 0 ? Math.round((100 * now) / full) : NaN
  const cycles = num(bat, 'cycle_count')
  return { present: true, ac, pct: Number.isFinite(pct) ? Math.min(100, Math.max(0, pct)) : null, state, remain: hours > 0 && hours < 100 ? Math.round(hours * 60) : null, cycles: cycles > 0 ? cycles : null, health: full > 0 && design > 0 ? Math.round((100 * full) / design) : null }
}

/** A disk's size and use from `fs.statfsSync`, counted like `df`: used / (used + available to a user). */
export function diskUse(st) {
  if (!st || !(st.blocks > 0)) return null
  const used = (st.blocks - st.bfree) * st.bsize
  const avail = st.bavail * st.bsize
  return { total: st.blocks * st.bsize, used, avail, pct: Math.round((1000 * used) / (used + avail)) / 10 }
}

// ---------- 공유 디스크 보기 (REQ-F-888) ----------

/**
 * Read by a child process (`node -e SHARED_PROBE_SCRIPT <path> <home>`): a network mount that stops answering holds
 * the reading thread, so the agent itself never touches the shared path. Prints one JSON line: whether it is a folder,
 * its real path, its device and the home folder's, and its statfs numbers.
 */
export const SHARED_PROBE_SCRIPT = `const fs=require('fs');const [,p,home]=process.argv;const o={dir:false};
try{const s=fs.statSync(p);o.dir=s.isDirectory();o.dev=s.dev;o.real=fs.realpathSync(p)}catch(e){o.code=e.code||'ERR'}
if(o.dir){try{const t=fs.statfsSync(p);o.st={type:t.type,bsize:t.bsize,blocks:t.blocks,bfree:t.bfree,bavail:t.bavail}}catch{}}
try{o.homeDev=fs.statSync(home).dev}catch{}
process.stdout.write(JSON.stringify(o))`

/** How long the shared path may take to answer before it counts as not connected. */
export const SHARED_PROBE_MS = 8000

// Linux statfs f_type magic numbers (linux/magic.h and the file systems' own headers).
const FS_NETWORK = [0xff534d42 /* cifs */, 0xfe534d42 /* smb2 */, 0x517b /* smb */, 0x6969 /* nfs */, 0x564c /* ncp */, 0x00c36400 /* ceph */, 0x5346414f /* afs */, 0x73757245 /* coda */, 0x01021997 /* 9p */]
const FS_LOCAL = [0xef53 /* ext2-4 */, 0x58465342 /* xfs */, 0x9123683e /* btrfs */, 0x2fc12fc1 /* zfs */, 0xf2f52010 /* f2fs */, 0x4d44 /* vfat */, 0x2011bab0 /* exfat */, 0x5346544e /* ntfs */, 0x7366746e /* ntfs3 */, 0x482b /* hfsplus */, 0x3153464a /* jfs */, 0x52654973 /* reiserfs */, 0x01021994 /* tmpfs */, 0x794c7630 /* overlay */]

/** A Linux file system's kind from its statfs type: 'network', 'local', or null when it is not known (fuse, …). */
export function fsTypeKind(type) {
  if ((typeof type !== 'number' || !Number.isInteger(type)) && typeof type !== 'bigint') return null
  const t = Number(BigInt.asUintN(32, BigInt(type)))
  return FS_NETWORK.includes(t) ? 'network' : FS_LOCAL.includes(t) ? 'local' : null
}

const MAC_NETWORK_FS = ['smbfs', 'nfs', 'afpfs', 'webdav', 'cifs', 'ftp']

/**
 * A macOS path's kind from `mount` output: the mount it is under (the longest mount point that holds it) is
 * 'network' by its file system (smbfs, nfs, …), 'local' when it says local, else null.
 */
export function macMountKind(out, real) {
  if (typeof out !== 'string' || typeof real !== 'string' || !real.startsWith('/')) return null
  let best = null
  for (const line of out.split('\n')) {
    const m = /^.+? on (\/.*?) \(([^()]*)\)$/.exec(line.trim())
    if (!m) continue
    const mp = m[1]
    const under = mp === '/' || real === mp || real.startsWith(`${mp}/`)
    if (under && (!best || mp.length > best.mp.length)) best = { mp, opts: m[2].split(',').map((x) => x.trim()) }
  }
  if (!best) return null
  if (MAC_NETWORK_FS.includes(best.opts[0])) return 'network'
  return best.opts.includes('local') ? 'local' : null
}

/**
 * The shared disk's line in the disk info (REQ-F-888), from what the child read (`probe`, null when it did not answer
 * in time) and the kind found for it. A path that is missing or not a folder is not connected, never an error.
 */
export function sharedDiskOf(where, probe, kind = null) {
  if (typeof where !== 'string' || !where) return null
  const off = (why) => ({ path: where, mounted: false, disk: null, kind: null, sameAsHome: false, why })
  if (!probe) return off('응답이 없어요(시간 초과)')
  if (!probe.dir) return off(!probe.code ? '폴더가 아니에요' : probe.code === 'ENOENT' || probe.code === 'ENOTDIR' ? '경로가 없어요' : `읽지 못했어요(${probe.code})`)
  const sameAsHome = probe.dev != null && probe.dev === probe.homeDev
  return { path: where, mounted: true, disk: diskUse(probe.st), kind: kind === 'network' || kind === 'local' ? kind : null, sameAsHome }
}

/**
 * The answer to the light `shared` disk op (1.485): only `{ shared }`, never the caches or a folder scan. null when
 * the server sent no usable path (the page then shows nothing).
 */
export function sharedOnly(sh) {
  return { shared: sh && typeof sh === 'object' ? sh : null }
}

/** How old a key gets before it changes by itself (1.319, REQ-S-083). */
export const KEY_ROTATE_MS = 24 * 3600_000

/** How many key changes the agent remembers (1.321, REQ-S-084). */
export const KEY_LOG_MAX = 5

/** A key change, newest first: when, why (`auto` · `site` · `gen`), and when a tab first came with the new key (`took`). */
export const noteRekey = (log, at, why) => [{ at, why, took: null }, ...(Array.isArray(log) ? log : [])].slice(0, KEY_LOG_MAX)

/** A request came with the current key: the newest change is taken up, once. Returns the same array when nothing changes. */
export function noteTook(log, now) {
  if (!Array.isArray(log) || !log[0] || log[0].took) return log
  return [{ ...log[0], took: now }, ...log.slice(1)]
}

/** What became of a change: taken up, still waiting (within the old key's grace), or missed (grace over, no tab came). */
export const rekeyResult = (e, now, graceMs) => (e?.took ? 'took' : now - (e?.at ?? 0) < graceMs ? 'waiting' : 'missed')

/**
 * Whether the key should change by itself now: it is KEY_ROTATE_MS old (no keyAt: older still), the linked tab can
 * take a new key and came with the current one, and the previous key is not still in its grace (changing again then
 * would drop it at once, before other browsers caught up).
 */
export function keyRotateDue({ now, keyAt, oldUntil, linked, rekey }) {
  if (!rekey || linked !== 'current') return false
  if (oldUntil && now < oldUntil) return false
  return now - (keyAt ?? 0) >= KEY_ROTATE_MS
}

export function browserApp(ua) {
  const s = String(ua ?? '')
  if (!/Macintosh/.test(s) || /HeadlessChrome/.test(s)) return null
  if (/Edg\//.test(s)) return 'com.microsoft.edgemac'
  if (/Firefox\//.test(s)) return 'org.mozilla.firefox'
  if (/Chrome\//.test(s)) return 'com.google.Chrome'
  if (/Safari\//.test(s)) return 'com.apple.Safari'
  return null
}

/** Whether a command's `rm -r` reaches outside cwd:an absolute or home path not under it, `..`, or after a cd away. */
function removesOutside(c, cwd, home) {
  const root = cwd ? path.resolve(cwd) : ''
  const movedAway = /(^|[;&|(]\s*)cd\s+(?!\.\/|[\w-])/.test(c) || /(^|[;&|(]\s*)cd\s+[^;&|]*\.\./.test(c)
  for (const m of c.matchAll(/(?:^|[;&|(]\s*|\bxargs\s+)rm\s+([^;&|\n]*)/g)) {
    const args = m[1].trim().split(/\s+/).filter(Boolean)
    const flags = args.filter((a) => a.startsWith('-'))
    if (!flags.some((f) => /^-[a-zA-Z]*[rR]/.test(f) || f === '--recursive')) continue
    for (const a of args.filter((x) => !x.startsWith('-')).map((x) => x.replace(/^['"]|['"]$/g, ''))) {
      if (a.includes('..') || a === '/' || /^\$/.test(a)) return true
      if (a.startsWith('/') || a.startsWith('~')) {
        const abs = a.startsWith('~') ? path.join(home || '/', a.slice(1)) : a
        if (!root || !(abs === root || abs.startsWith(`${root}/`))) return true
      } else if (movedAway) return true
    }
  }
  return false
}

/**
 * What a session is told before anything else: the bridge's own words, the person's default prompt, and, for a
 * copy made while the original was working (REQ-F-401), that the original keeps that work. A copy inherits the
 * whole conversation, a summary's "still to do" list among it, and otherwise took the original's unfinished work
 * for its own: it picked it up, or asked whether to finish it, while the original went on with it.
 */
export function sessionPrompt(bridge, s) {
  const fork = s?.forkOf && /^[\w-]{8}$/.test(String(s.forkOf))
    ? `[복제된 세션] 이 세션은 ${s.forkOf} 세션이 일하던 도중에 복제한 것입니다. 복제할 때 진행 중이던 작업과 대화에 남아 있는 할 일(요약의 남은 일 포함)은 원본 세션이 계속 맡고 있습니다. 사용자가 이 세션에서 그 일을 하라고 직접 말하지 않는 한 그 일을 이어서 하거나 마저 할지 묻지 말고, 이 세션에 새로 온 요청만 처리하세요. 원본이 쓰는 worktree·브랜치·임시 파일도 건드리지 마세요.`
    : ''
  return [bridge, String(s?.sysPrompt ?? '').trim(), routingPrompt(s?.routing), fork, worktreeGoneNote(s?.worktreeGone)].filter(Boolean).join('\n\n')
}

/**
 * What a session is told when the worktree it worked in was merged and removed from the disk page (REQ-F-805):
 * its folder is then an empty one made again so the conversation can be resumed in it, and work goes on in the
 * repository's main checkout. Only the fields the agent itself wrote, each checked, reach the prompt.
 */
export function worktreeGoneNote(g) {
  const ok = (v) => typeof v === 'string' && v.length > 0 && v.length <= 300 && !/[\n\r`]/.test(v)
  if (!g || !ok(g.path) || !ok(g.repo)) return ''
  const branch = ok(g.branch) ? ` 브랜치 ${g.branch} 는` : ''
  const base = ok(g.base) ? ` ${g.base} 에` : ''
  return `[정리된 worktree] 이 세션이 쓰던 worktree ${g.path} 는${branch}${base} 머지된 뒤 디스크 관리에서 정리(git worktree remove)됐습니다. 지금 작업 폴더는 대화를 이어 가려고 다시 만든 빈 폴더입니다. 그 안의 파일이나 브랜치를 찾지 말고, 이어서 할 일이 있으면 저장소 ${g.repo} 에서 기본 브랜치를 받은 뒤 새 worktree 를 만들어 하세요.`
}

/**
 * The sessions in a worktree (REQ-F-805): each `{sid, alive}`, a live one being any whose claude has not exited.
 * A session is in it when the folder it started in or the one it works in now (`dirs`) is the worktree or inside it:
 * a session that moved into a worktree (EnterWorktree) keeps the folder it started in.
 */
export function worktreeSessions(real, list) {
  const inside = (d) => typeof d === 'string' && (d === real || d.startsWith(`${real}/`))
  return list.filter((x) => (x.dirs ?? []).some(inside)).map((x) => ({ sid: x.sid, alive: x.alive }))
}

/** The folder a transcript's last lines say the conversation was in, or null: each line carries its `cwd`. */
export function lastCwd(tail) {
  const all = [...String(tail).matchAll(/"cwd":"((?:[^"\\]|\\.)*)"/g)]
  if (!all.length) return null
  try {
    const v = JSON.parse(`"${all[all.length - 1][1]}"`)
    return v.startsWith('/') ? v : null
  } catch {
    return null
  }
}

// ---------- 디스크 관리 (REQ-F-801) ----------

/**
 * The caches the disk page offers to clear: each is made again by its own tool when next needed, so clearing loses
 * nothing but a download. Only these fixed places are ever cleared; the site names an id, never a path. `how`:
 * `contents` empties the folders, `readonly` does too after making them writable (Go's module cache is read-only),
 * `trash` empties the Trash, which is the one that cannot be undone.
 */
export function diskCaches(home, platform, stateDir = path.join(home, '.claude-bridge')) {
  const mac = platform === 'darwin'
  const c = (p) => path.join(home, p)
  const lib = (p) => c(path.join('Library', p))
  const xdg = (p) => c(path.join('.cache', p))
  return [
    { id: 'npm', title: 'npm 캐시', paths: [c('.npm/_cacache')], how: 'contents' },
    { id: 'yarn', title: 'Yarn 캐시', paths: [mac ? lib('Caches/Yarn') : xdg('yarn'), c('.yarn/berry/cache')], how: 'contents' },
    { id: 'pnpm', title: 'pnpm 캐시', paths: [mac ? lib('Caches/pnpm') : xdg('pnpm')], how: 'contents' },
    { id: 'homebrew', title: 'Homebrew 내려받기', paths: [mac ? lib('Caches/Homebrew') : xdg('Homebrew')], how: 'contents' },
    { id: 'go-build', title: 'Go 빌드 캐시', paths: [mac ? lib('Caches/go-build') : xdg('go-build')], how: 'contents' },
    { id: 'go-mod', title: 'Go 모듈 캐시', paths: [c('go/pkg/mod')], how: 'readonly' },
    { id: 'pip', title: 'pip 캐시', paths: [mac ? lib('Caches/pip') : xdg('pip')], how: 'contents' },
    { id: 'playwright', title: 'Playwright 브라우저', paths: [mac ? lib('Caches/ms-playwright') : xdg('ms-playwright')], how: 'contents' },
    // 스냅샷 저장 화면 (REQ-F-906): the pages this Mac drew for a phone, shown again at once; drawn anew when gone.
    { id: 'snapshots', title: '스냅샷 저장 화면', paths: [path.join(stateDir, 'cache', 'snapshots')], how: 'contents' },
    ...(mac
      ? [
          { id: 'xcode-derived', title: 'Xcode 빌드 산출물(DerivedData)', paths: [lib('Developer/Xcode/DerivedData')], how: 'contents' },
          { id: 'simulator-caches', title: '시뮬레이터 캐시', paths: [lib('Developer/CoreSimulator/Caches')], how: 'contents' },
        ]
      : []),
    { id: 'trash', title: '휴지통', paths: mac ? [c('.Trash')] : [c('.local/share/Trash/files'), c('.local/share/Trash/info')], how: 'trash', irreversible: true },
  ]
}

/** Where a folder moved out of the way goes: the Trash, from which it can be put back. */
export const trashDir = (home, platform) => (platform === 'darwin' ? path.join(home, '.Trash') : path.join(home, '.local/share/Trash/files'))

/**
 * Folders macOS guards with a permission prompt (TCC). Measuring them from the agent could put up a dialog no one is
 * there to answer and hang the measuring, so the disk page leaves them unmeasured, and the folders holding them are
 * measured only by opening them.
 */
export function guardedDirs(home, platform) {
  if (platform !== 'darwin') return []
  const c = (p) => path.join(home, p)
  return ['Desktop', 'Documents', 'Downloads', 'Pictures', 'Movies', 'Music', '.Trash', 'Library/Mail', 'Library/Messages', 'Library/Safari', 'Library/Containers', 'Library/Group Containers', 'Library/Calendars', 'Library/Reminders', 'Library/Photos', 'Library/Mobile Documents', 'Library/Application Support/AddressBook', 'Library/Application Support/CallHistoryDB', 'Library/Application Support/com.apple.TCC', 'Library/Cookies', 'Library/HomeKit', 'Library/IdentityServices', 'Library/Metadata', 'Library/Suggestions', 'Library/Accounts'].map(c)
}

/**
 * The top of the external or network disk `real` sits on (/Volumes/<name> on macOS, under /mnt, /media or
 * /run/media on Linux), or null when it is on the home folder's disk or on some other system disk. The top is the
 * highest folder on the way up that is still on the same device. `stat` is fs.statSync, swappable for tests.
 */
export function outerMount(real, { home, platform, stat = fs.statSync }) {
  const dev = stat(real).dev
  if (dev === stat(home).dev) return null
  let top = real
  for (;;) {
    const up = path.dirname(top)
    if (up === top || stat(up).dev !== dev) break
    top = up
  }
  const ok = platform === 'darwin' ? path.dirname(top) === '/Volumes' : /^\/(mnt|media|run\/media)\/./.test(top)
  return ok ? top : null
}

/**
 * Where a folder on an outer disk goes when thrown away: that disk's own Trash, so it is a rename and not a copy
 * across disks. macOS: <top>/.Trashes/<uid> (Finder empties it with the Trash). Linux: the freedesktop top-directory
 * Trash <top>/.Trash-<uid>/files, with its notes in …/info.
 */
export function outerTrashDir(top, platform, uid) {
  return platform === 'darwin' ? path.join(top, '.Trashes', String(uid)) : path.join(top, `.Trash-${uid}`, 'files')
}

/** Names under the home folder whose insides are secrets or the system's own: never moved by the disk page. */
const KEEP_UNDER_HOME = ['.ssh', '.gnupg', '.aws', '.kube', '.docker', '.config', '.local', '.password-store', 'Library']

/**
 * Why a path cannot be moved to the Trash from the disk page, or null when it can. `real`: the path with its parent
 * folders resolved (the item itself may be a link, which is moved as a link). Inside the home folder only, never a
 * folder right under it, nothing inside KEEP_UNDER_HOME but caches two levels into ~/Library (~/Library/Caches/<x>),
 * not the Trash itself, and not a folder that holds (or is inside) what the agent and Claude keep or a session's folder.
 */
export function diskTrashable(real, { home, keep = [], sessions = [], platform }) {
  const rel = path.relative(home, real)
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return '홈 폴더 안만 옮길 수 있어요'
  const parts = rel.split(path.sep)
  if (parts.length < 2) return '홈 바로 아래 폴더는 옮길 수 없어요'
  const bin = trashDir(home, platform)
  if (real === bin || real.startsWith(`${bin}${path.sep}`)) return '이미 휴지통 안에 있어요'
  if (KEEP_UNDER_HOME.includes(parts[0])) {
    const cacheItem = parts[0] === 'Library' && parts[1] === 'Caches' && parts.length >= 3
    if (!cacheItem) return `~/${parts[0]} 안은 설정·비밀값이 있어 옮길 수 없어요(~/Library/Caches 안은 돼요)`
  }
  for (const d of guardedDirs(home, platform)) if (real === d || d.startsWith(`${real}${path.sep}`) || real.startsWith(`${d}${path.sep}`)) return 'macOS 가 지키는 폴더라 옮길 수 없어요'
  for (const k of keep) if (k && (real === k || k.startsWith(`${real}${path.sep}`) || real.startsWith(`${k}${path.sep}`))) return '에이전트·Claude 가 쓰는 폴더라 옮길 수 없어요'
  for (const s of sessions) if (s && (real === s || s.startsWith(`${real}${path.sep}`))) return '열린 세션의 작업 폴더가 들어 있어 옮길 수 없어요(세션을 먼저 끝내 주세요)'
  return null
}

/**
 * Why a folder cannot be listed by the disk page's scan, or null when it can. `real`: the folder with every link
 * resolved, the item itself too: a link inside the home folder that points outside it, or into a folder macOS guards,
 * is not followed (an operator granted 디스크 정리 도움 sees the home folder only, REQ-F-804).
 */
export function diskScanWhy(real, { home, platform }) {
  const rel = path.relative(home, real)
  if (rel.startsWith('..') || path.isAbsolute(rel)) return '홈 폴더 밖을 가리키는 링크라 열지 않아요'
  if (personalDir(real, { home, platform })) return null
  for (const d of guardedDirs(home, platform)) if (real === d || real.startsWith(`${d}${path.sep}`)) return 'macOS 가 지키는 폴더라 열지 않아요'
  return null
}

/**
 * The person's own folders macOS guards (REQ-F-887): Desktop, Documents, Downloads, Pictures, Movies, Music. Unlike
 * mail, messages or app data they hold what the person put there, so the disk page lists them (the owner, or the
 * operator the owner granted 디스크 정리 도움) — read by a child process with a time limit, since macOS may hold the
 * read on a permission prompt. Nothing in them is moved to the Trash from the page.
 */
export const PERSONAL_DIRS = ['Desktop', 'Documents', 'Downloads', 'Pictures', 'Movies', 'Music']
export const personalDirs = (home, platform) => (platform === 'darwin' ? PERSONAL_DIRS.map((d) => path.join(home, d)) : [])
/** The personal folder `p` is in (or is), or null. */
export const personalDir = (p, { home, platform }) => personalDirs(home, platform).find((d) => p === d || p.startsWith(`${d}${path.sep}`)) ?? null

/**
 * `find <dir> -mindepth 1 -maxdepth 1 -exec du -skx {} +` and `ls -1AF <dir>` of one folder into its items: {name, kind, size}. The folder's own du line
 * and anything whose name would leave the folder are left out.
 */
export function duItems(dir, duOut, lsOut) {
  const kinds = new Map()
  for (const l of String(lsOut ?? '').split('\n')) {
    if (!l) continue
    const m = /^(.*?)([/@*=|%]?)$/.exec(l)
    kinds.set(m[1], m[2] === '/' ? 'dir' : m[2] === '@' ? 'link' : 'file')
  }
  const out = []
  for (const l of String(duOut ?? '').split('\n')) {
    const m = /^(\d+)\t(.*)$/.exec(l)
    if (!m || path.dirname(m[2]) !== dir) continue
    const name = path.basename(m[2])
    if (!name || name === '.' || name === '..') continue
    out.push({ name, kind: kinds.get(name) ?? 'file', size: Number(m[1]) * 1024 })
  }
  return out
}

/**
 * `diskutil apfs list -plist` (as JSON): the container holding the Data volume, each volume with what it uses. The
 * System, Preboot, VM and Recovery volumes are where df counts space no folder under / shows.
 */
export function apfsVolumes(j) {
  const cs = Array.isArray(j?.Containers) ? j.Containers : []
  const c = cs.find((x) => (x?.Volumes ?? []).some((v) => (v?.Roles ?? []).includes('Data')))
  if (!c) return null
  const vols = c.Volumes.map((v) => ({ name: String(v?.Name ?? ''), role: String((v?.Roles ?? [])[0] ?? ''), used: Number(v?.CapacityInUse) || 0 }))
  return { total: Number(c.CapacityCeiling) || null, free: Number(c.CapacityFree) || null, volumes: vols.sort((a, b) => b.used - a.used) }
}

/** `tmutil listlocalsnapshots /`: how many local snapshots (their space is in the volume's use, not in any folder). */
export const snapshotCount = (out) => String(out ?? '').split('\n').filter((l) => /com\.apple\.TimeMachine\.|^com\.apple\./.test(l.trim())).length

/** `du -sk` output's first number, in bytes, or null. */
export const duBytes = (out) => {
  const n = Number(/^(\d+)/.exec(String(out ?? '').trim())?.[1])
  return Number.isFinite(n) ? n * 1024 : null
}

/** `git worktree list --porcelain`, without the main checkout (the first entry): path, HEAD, branch (short) or null. */
export function parseWorktrees(text) {
  const out = []
  for (const block of String(text ?? '').split(/\n\s*\n/)) {
    const path_ = /^worktree (.+)$/m.exec(block)?.[1]
    if (!path_) continue
    out.push({ path: path_, head: /^HEAD ([0-9a-f]{7,64})$/m.exec(block)?.[1] ?? null, branch: /^branch refs\/heads\/(.+)$/m.exec(block)?.[1] ?? null, prunable: /^prunable\b/m.test(block), locked: /^locked\b/m.test(block) })
  }
  return out.slice(1)
}

/** How long a worktree touched recently is left alone: another Claude, not a bridge session, may be working in it. */
export const WORKTREE_QUIET_MS = 60 * 60_000

/**
 * Why a worktree is not removed by 머지된 worktree 정리 (REQ-F-802), or null when it is: its commits are all in the
 * default branch, nothing is changed or untracked in it, it is not locked, no open session works in it, and it was
 * not touched in WORKTREE_QUIET_MS.
 */
export function worktreeWhy({ merged, dirty, locked, active, touched, now }) {
  if (active) return '살아 있는 세션이 쓰는 중'
  if (locked) return '잠겨 있음(git worktree lock)'
  if (dirty) return '고친 것·새 파일이 남아 있음'
  if (!merged) return '기본 브랜치에 머지되지 않음'
  if (touched && now - touched < WORKTREE_QUIET_MS) return '최근 1시간 안에 쓰임'
  return null
}

// ---------- 깊게 찾기 (REQ-F-885) ----------
// What the plain disk buttons do not see: what df counts but the folders do not add up to, app clones left in the
// per-user X folder when an app was killed, Docker's failed builds and the VM disk that does not shrink by itself,
// and folders git ignores. Judged here; the agent only measures and acts.

/** A clone made in the last hour may belong to an app still starting: kept. */
export const CLONE_QUIET_MS = 3_600_000
/** The app folders under X that hold clones (com.google.Chrome.code_sign_clone, …). */
export const CLONE_DIR_RE = /^[\w.-]+\.code_sign_clone$/
/** The per-user X folder, a sibling of DARWIN_USER_TEMP_DIR (`getconf DARWIN_USER_TEMP_DIR`, …/T/). */
export const userXDir = (tempDir) => path.join(path.dirname(String(tempDir).replace(/\/+$/, '')), 'X')

/** Why one clone is not removed, or null when it is: no running app has it open and it is over an hour old. */
export function cloneWhy({ inUse, mtimeMs, now }) {
  if (inUse) return '실행 중인 앱이 쓰는 중'
  if (!(now - mtimeMs >= CLONE_QUIET_MS)) return '최근 1시간 안에 생김'
  return null
}

/**
 * An app folder under X (the real path) that is a real folder: not a link, and its real path is itself. A link would
 * make the reads and the removal below go through it to a folder outside X.
 */
function cloneAppDirOk(x, app) {
  if (!CLONE_DIR_RE.test(String(app ?? ''))) return false
  const p = path.join(x, app)
  try {
    const st = fs.lstatSync(p)
    return st.isDirectory() && !st.isSymbolicLink() && fs.realpathSync(p) === p
  } catch {
    return false
  }
}
/** One clone under a checked app folder: a real entry, not a link, whose real parent is that folder. */
function cloneEntryOk(x, app, name) {
  const s = String(name ?? '')
  if (!s || s === '.' || s === '..' || s.includes('/') || s.includes('\0')) return null
  const p = path.join(x, app, s)
  try {
    const st = fs.lstatSync(p)
    if (st.isSymbolicLink()) return null
    if (fs.realpathSync(path.dirname(p)) !== path.join(x, app)) return null
    return st
  } catch {
    return null
  }
}

/**
 * The clones under X (its real path) as they are on disk: `{ app, name, mtimeMs }`. An app folder or a clone that is a
 * link, or whose real path leaves X, is not listed at all, so it is never judged removable.
 */
export function cloneEntries(x) {
  const out = []
  let apps = []
  try {
    apps = fs.readdirSync(x).filter((n) => CLONE_DIR_RE.test(n))
  } catch {
    return out
  }
  for (const app of apps) {
    if (!cloneAppDirOk(x, app)) continue
    let ents = []
    try {
      ents = fs.readdirSync(path.join(x, app))
    } catch {
      continue
    }
    for (const name of ents) {
      const st = cloneEntryOk(x, app, name)
      if (st) out.push({ app, name, mtimeMs: st.mtimeMs })
    }
  }
  return out
}

/**
 * Removes one clone, checking again right before: X is still its own real path, the app folder is a real folder in it,
 * and the clone is a real entry in that folder (a link swapped in after the listing is refused). True when removed.
 */
export function removeClone(x, app, name) {
  try {
    if (fs.realpathSync(x) !== x) return false
  } catch {
    return false
  }
  if (!cloneAppDirOk(x, app) || !cloneEntryOk(x, app, name)) return false
  fs.rmSync(path.join(x, app, String(name)), { recursive: true, force: true })
  return true
}

/** `lsof -F n` output → the clones (`<app folder>/<clone>`) some process has a file open in. */
export function openClones(lsofOut, xDir) {
  const out = new Set()
  const pre = `n${String(xDir).replace(/\/+$/, '')}/`
  for (const l of String(lsofOut ?? '').split('\n')) {
    if (!l.startsWith(pre)) continue
    const [app, clone] = l.slice(pre.length).split('/')
    if (clone && CLONE_DIR_RE.test(app)) out.add(`${app}/${clone}`)
  }
  return out
}

/**
 * `docker ps -a --size --format '{{json .}}'` lines → the containers 정리 removes: stopped after failing (exit code
 * not 0) and with nothing mounted. A stopped service that ended cleanly, or one holding a volume, is never one.
 */
export function dockerLeftovers(lines) {
  const out = []
  for (const l of String(lines ?? '').split('\n')) {
    let c
    try {
      c = JSON.parse(l)
    } catch {
      continue
    }
    const code = /^Exited \((\d+)\)/.exec(String(c?.Status ?? ''))?.[1]
    if (c?.State !== 'exited' || !code || code === '0' || String(c.Mounts ?? '').trim()) continue
    out.push({ id: String(c.ID ?? ''), name: String(c.Names ?? ''), image: String(c.Image ?? ''), status: String(c.Status), size: String(c.Size ?? '') })
  }
  return out.filter((x) => /^[0-9a-f]{6,64}$/.test(x.id))
}

/** `git ls-files -o -i --exclude-standard --directory` output → the ignored folders (relative, no trailing /), at most `max`. */
export function ignoredDirs(out, max = 200) {
  return String(out ?? '')
    .split('\n')
    .filter((l) => l.endsWith('/') && !l.startsWith('../') && !l.includes('\0'))
    .map((l) => l.slice(0, -1))
    .filter((l) => l && !l.split('/').includes('.git'))
    .slice(0, max)
}

// ---------- hooks (agent.json, REQ-F-821) ----------
// A command the Mac's owner names runs after a session starts, closes or ends a turn, with {name, at, session: {id,
// cwd, host}} on stdin. No shell; `~` is the home folder. What it does is the owner's affair (it may reach out, an
// exception to the agent never connecting anywhere but the bridge); a failure is a line in the log, nothing more.

export const AGENT_HOOKS = ['session.create.after', 'session.close.after', 'session.done.after']
export const AGENT_HOOK_MS = 10_000

/** The usable entries of agent.json `hooks` (name -> absolute commands) and what is wrong with the rest. */
export function hookList(h, expandHome) {
  const out = {}
  const bad = []
  if (h === undefined) return { out, bad }
  if (!h || typeof h !== 'object' || Array.isArray(h)) return { out, bad: ['hooks 는 {"이름": [{"run": "명령"}]} 모양이어야 합니다'] }
  for (const [name, list] of Object.entries(h)) {
    if (!AGENT_HOOKS.includes(name)) {
      bad.push(`모르는 훅 ${name} (받는 이름: ${AGENT_HOOKS.join(', ')})`)
      continue
    }
    for (const x of Array.isArray(list) ? list : [null]) {
      const run = typeof x?.run === 'string' ? expandHome(x.run.trim()) : ''
      if (!run || !path.isAbsolute(run)) {
        bad.push(`${name} 의 run 은 명령의 절대 경로(또는 ~/…)여야 합니다`)
        continue
      }
      ;(out[name] ??= []).push(run)
    }
  }
  return { out, bad }
}

/** Runs one hook command with body on stdin; onFail(why) when it cannot start, exits non-zero or takes too long. */
export function runHook(run, body, cwd, onFail, ms = AGENT_HOOK_MS) {
  try {
    const child = execFile(run, [], { timeout: ms, maxBuffer: 64 * 1024, cwd }, (err) => {
      if (err) onFail(err.killed ? '시간 초과' : String(err.code ?? err.message))
    })
    child.stdin?.on('error', () => {}) // a command that does not read stdin
    child.stdin?.end(body)
  } catch (e) {
    onFail(e.message)
  }
}

/**
 * When this Mac takes a new agent (REQ-F-832). `night` (the default) only between `from` and `to` o'clock, this
 * Mac's local time; `always` as soon as one arrives. An update restarts the agent for a few seconds, and doing that
 * in the middle of someone's work broke a turn on a Mac whose restart took longer than the hooks wait.
 */
export const UPDATE_MODES = ['night', 'always']
export const UPDATE_WINDOW_DEFAULT = Object.freeze({ from: 4, to: 6 })
const hourOk = (h) => Number.isInteger(h) && h >= 0 && h <= 23

/**
 * The policy kept in agent.json, with the defaults filled in; anything malformed falls back to the default.
 * `skipBusy` (on unless turned off): at night, not while a session is working; a window that ends busy is skipped
 * and the update waits for the next night.
 */
export function updatePolicyOf(c) {
  const mode = UPDATE_MODES.includes(c?.mode) ? c.mode : 'night'
  const ok = hourOk(c?.from) && hourOk(c?.to) && c.from !== c.to
  return { mode, from: ok ? c.from : UPDATE_WINDOW_DEFAULT.from, to: ok ? c.to : UPDATE_WINDOW_DEFAULT.to, skipBusy: c?.skipBusy !== false }
}

/** Why a policy the site sends is refused, or null when it is fine. */
export function updatePolicyError(p) {
  if (!UPDATE_MODES.includes(p?.mode)) return '업데이트 방식은 night 또는 always 예요'
  if (!hourOk(p.from) || !hourOk(p.to)) return '업데이트 시간은 0~23시예요'
  if (p.from === p.to) return '시작과 끝 시간이 같아요'
  if (p.skipBusy !== undefined && typeof p.skipBusy !== 'boolean') return 'skipBusy 는 참·거짓이에요'
  return null
}

/** Whether hour (0~23) falls in [from, to); a window like 22~2 runs past midnight. */
export const inUpdateWindow = (hour, from, to) => (from < to ? hour >= from && hour < to : hour >= from || hour < to)

/**
 * Whether a pending update may go in now: asked for by hand, always, or inside the night window, and then not while
 * a session is working (`busy`) when the policy says so.
 */
export const updateDue = (policy, hour, now = false, busy = false) => !!now || policy.mode === 'always' || (inUpdateWindow(hour, policy.from, policy.to) && !(policy.skipBusy && busy))

// ---------- 정비 재부팅: a Mac restarted on purpose, at a quiet hour, for what only a restart gives back ----------
// Chrome copies itself into the per-user X folder at launch (com.google.Chrome.code_sign_clone) and removes the copy
// only when it quits normally; a Chrome that is killed (automation) leaves it, and only the OS clears that folder, at
// boot. One Mac had 111 of them (about 29 GB) after 49 days up. These decide when and what; agent.mjs does it.

/**
 * The signal the agent quits a Chrome it started with (1.553). Not SIGTERM: Chrome takes SIGTERM as the session
 * ending (chrome_browser_main_posix.cc: chrome::SessionEnding()), saves its state and exits without the normal
 * teardown, so the clone-cleanup helper (code_sign_clone_manager.mm, started from that teardown) never runs and
 * every quit left a clone of about 2 GB in X. SIGINT is Exit(): the same graceful quit as closing the last window,
 * cookies written and the clone removed (seen on a Mac mini with Chrome 157: SIGTERM and SIGKILL left it, SIGINT and
 * SIGHUP did not).
 */
export const CHROME_QUIT_SIGNAL = 'SIGINT'

export const REBOOT_DEFAULT = Object.freeze({ on: false, day: 0, from: 4, to: 6, minClones: 40, minFreeGB: 30, failMin: 10 })
const dayOk = (d) => Number.isInteger(d) && d >= 0 && d <= 6
const countOk = (n) => Number.isInteger(n) && n >= 0
const failOk = (m) => Number.isInteger(m) && m >= 2 && m <= 60

/**
 * The policy kept in agent.json, defaults filled in. Off unless turned on. `day` 0 (Sunday) ~ 6 and [from, to) is the
 * window; minClones / minFreeGB are the two reasons to restart, 0 turning that one off (both 0: every week).
 */
export function rebootPolicyOf(c) {
  const D = REBOOT_DEFAULT
  const win = hourOk(c?.from) && hourOk(c?.to) && c.from !== c.to
  return {
    on: c?.on === true,
    day: dayOk(c?.day) ? c.day : D.day,
    from: win ? c.from : D.from,
    to: win ? c.to : D.to,
    minClones: countOk(c?.minClones) ? c.minClones : D.minClones,
    minFreeGB: countOk(c?.minFreeGB) ? c.minFreeGB : D.minFreeGB,
    failMin: failOk(c?.failMin) ? c.failMin : D.failMin,
  }
}

/** Why a policy the site sends is refused, or null when it is fine. */
export function rebootPolicyError(p) {
  if (typeof p?.on !== 'boolean') return 'on 은 참·거짓이에요'
  if (!dayOk(p.day)) return '요일은 0(일)~6(토)이에요'
  if (!hourOk(p.from) || !hourOk(p.to)) return '재부팅 시간은 0~23시예요'
  if (p.from === p.to) return '시작과 끝 시간이 같아요'
  if (!countOk(p.minClones)) return 'minClones 는 0 이상의 정수예요'
  if (!countOk(p.minFreeGB)) return 'minFreeGB 는 0 이상의 정수예요'
  if (p.failMin !== undefined && !failOk(p.failMin)) return 'failMin 은 2~60분이에요'
  return null
}

/**
 * Why the Mac should restart now ({day, hour} local), or null. A window past midnight (22~2) belongs to the day it
 * starts on, so 1 o'clock on Monday is Sunday's window. A fact that could not be read (null) is no reason.
 */
export function rebootWhy(policy, at, facts = {}) {
  if (!policy?.on || !inUpdateWindow(at.hour, policy.from, policy.to)) return null
  const day = policy.from > policy.to && at.hour < policy.to ? (at.day + 6) % 7 : at.day
  if (day !== policy.day) return null
  const why = []
  if (policy.minClones && Number.isFinite(facts.clones) && facts.clones >= policy.minClones) why.push(`Chrome 복제본 ${facts.clones}개(기준 ${policy.minClones}개)`)
  if (policy.minFreeGB && Number.isFinite(facts.freeGB) && facts.freeGB < policy.minFreeGB) why.push(`남은 공간 ${facts.freeGB}GB(기준 ${policy.minFreeGB}GB)`)
  if (!policy.minClones && !policy.minFreeGB) why.push('매주 정해진 재부팅')
  return why.length ? why.join(', ') : null
}

/** What keeps the Mac from restarting now, one line each; empty when nothing does. */
export function rebootBlockers(sessions) {
  const out = []
  for (const s of sessions ?? []) {
    const n = s.name || s.id || '세션'
    if (s.working) out.push(`${n}: 턴이 도는 중`)
    if (s.bg > 0) out.push(`${n}: 백그라운드 작업 ${s.bg}개`)
    if (s.waiting) out.push(`${n}: 답을 기다리는 중`)
    if (s.card) out.push(`${n}: 열린 카드`)
    if (s.delegating > 0) out.push(`${n}: 다른 맥에 맡긴 일 ${s.delegating}개`)
    if (s.launching) out.push(`${n}: 뜨는 중`)
  }
  return out
}

/**
 * Why this Mac would not come back by itself after a restart, one line each; empty when it would. `autoLoginUser`
 * is `defaults read /Library/Preferences/com.apple.loginwindow autoLoginUser`, `fileVault` is `fdesetup status`
 * (neither needs sudo), `background` the headless link mode: without it nothing opens the link page after boot.
 */
export function rebootPreflight({ user, autoLoginUser, fileVault, background }) {
  const out = []
  if (String(autoLoginUser ?? '').trim() !== user) out.push(`자동 로그인이 ${user} 로 켜져 있지 않아요: 재부팅 뒤 로그인 화면에서 멈춰요`)
  if (!/FileVault is Off/.test(String(fileVault ?? ''))) out.push('FileVault 가 꺼져 있지 않아요(또는 확인하지 못했어요): 재부팅 뒤 디스크 잠금 화면에서 멈춰요')
  if (!background) out.push('헤드리스 연동 모드가 꺼져 있어요: 재부팅 뒤 사이트와 다시 이을 길이 없어요')
  return out
}

/** Chrome's clone folder, a sibling of DARWIN_USER_TEMP_DIR (`getconf DARWIN_USER_TEMP_DIR`, …/T/): …/X/com.google.Chrome.code_sign_clone. */
export const chromeCloneDir = (tempDir) => path.join(path.dirname(String(tempDir).replace(/\/+$/, '')), 'X', 'com.google.Chrome.code_sign_clone')

/** `sysctl -n kern.boottime` ("{ sec = 1794070800, usec = 12 } Sun Nov  8 02:00:00 2026") in ms, or null. */
export function bootTimeOf(text) {
  const m = /sec = (\d+), usec = (\d+)/.exec(String(text ?? ''))
  return m ? Number(m[1]) * 1000 + Math.floor(Number(m[2]) / 1000) : null
}

/**
 * Where a restart asked for (reboot.json, phase 'requested' at requestedAt ms) stands: 'back' once the Mac booted
 * after it, 'failed' when failMin minutes went by without a boot (an unsaved document's dialog stops a restart),
 * 'waiting' before that; any other record its own phase, no record null.
 */
export function rebootPhase(rec, bootAt, now, failMin = REBOOT_DEFAULT.failMin) {
  if (rec?.phase !== 'requested' || !Number.isFinite(rec.requestedAt)) return rec?.phase ?? null
  if (Number.isFinite(bootAt) && bootAt > rec.requestedAt) return 'back'
  return now - rec.requestedAt > failMin * 60_000 ? 'failed' : 'waiting'
}

/**
 * The same checks before and after, side by side. services: label -> {pid} from `launchctl list` (a pid: running;
 * none: loaded, not running); docker: 'running' | 'stopped' | null; clones and freeGB are only shown.
 */
export function rebootDiff(before = {}, after = {}) {
  const lines = []
  const state = (s) => (s?.pid ? '실행 중' : s ? '등록됨(멈춤)' : '없음')
  for (const [label, b] of Object.entries(before.services ?? {})) {
    const a = after.services?.[label]
    lines.push({ what: label, before: state(b), after: state(a), ok: b?.pid ? !!a?.pid : !!a })
  }
  if (before.docker) lines.push({ what: 'Docker', before: before.docker, after: after.docker ?? '확인 못 함', ok: before.docker !== 'running' || after.docker === 'running' })
  const shown = (v, unit) => (Number.isFinite(v) ? `${v}${unit}` : '확인 못 함')
  if (before.clones !== undefined) lines.push({ what: 'Chrome 복제본', before: shown(before.clones, '개'), after: shown(after.clones, '개'), ok: true })
  if (before.freeGB !== undefined) lines.push({ what: '남은 공간', before: shown(before.freeGB, 'GB'), after: shown(after.freeGB, 'GB'), ok: true })
  return { lines, bad: lines.filter((l) => !l.ok).length }
}

/** The launchd jobs whose state is kept before a restart and compared after: the agent's own and colima's. */
export const REBOOT_LABELS = Object.freeze(['dev.claude-bridge.agent', 'sh.brew.colima'])
const LABEL_RE = /^[\w.-]{1,100}$/

/** REBOOT_LABELS and the owner's own (agent.json `reboot.watch`, launchd labels), at most 20, each once. */
export function rebootWatchOf(c) {
  const own = Array.isArray(c?.watch) ? c.watch.filter((x) => typeof x === 'string' && LABEL_RE.test(x)) : []
  return [...new Set([...REBOOT_LABELS, ...own])].slice(0, 20)
}

/**
 * `launchctl list` ("PID\tStatus\tLabel" lines, "-" for no pid) -> label -> {pid} for the labels asked for: a pid
 * number when it runs, null when it is loaded and not running; a label not listed is null (not loaded).
 */
export function launchctlList(text, labels) {
  const got = new Map()
  for (const line of String(text ?? '').split('\n')) {
    const [pid, , label] = line.trim().split(/\s+/)
    if (label && label !== 'Label') got.set(label, /^\d+$/.test(pid) ? Number(pid) : null)
  }
  return Object.fromEntries(labels.map((l) => [l, got.has(l) ? { pid: got.get(l) } : null]))
}

/** What health and the site show of reboot.json: no session list, no services, only where it stands. */
export function rebootSummary(rec) {
  if (!rec || typeof rec !== 'object' || typeof rec.phase !== 'string') return null
  const n = (v) => (Number.isFinite(v) ? v : null)
  return { id: String(rec.id ?? ''), phase: rec.phase, reason: String(rec.reason ?? ''), requestedAt: n(rec.requestedAt), backAt: n(rec.backAt), failedAt: n(rec.failedAt), error: rec.error ? String(rec.error).slice(0, 300) : null }
}

/** `CB_BOOTTIME` (tests): ms, or text like `sysctl -n kern.boottime`; otherwise the sysctl text itself. */
export const bootTimeFrom = (env, sysctlText) => (env ? (/^\d+$/.test(env) ? Number(env) : bootTimeOf(env)) : bootTimeOf(sysctlText))

const TMP_RE = /^\/(private\/)?tmp\//

/**
 * Which sessions saved just before the restart to open again, and why the rest are not: one closed, asleep or moved
 * to another Mac stays so; one whose conversation already runs (`running`, conversation ids) is not opened twice;
 * one whose folder is gone is not started there (a /tmp folder does not outlive a boot); at most `max`.
 */
export function rebootResumeList(saved, { running = [], exists = () => true, max = 10 } = {}) {
  const seen = new Set(running)
  const resume = []
  const skip = []
  for (const s of saved ?? []) {
    let why = null
    if (!s?.conv) why = '대화 id 가 없어요'
    else if (s.closed || s.sleeping || s.moved) why = '닫았거나 쉬거나 옮긴 세션이에요'
    else if (seen.has(s.conv)) why = '이미 떠 있어요'
    else if (!exists(s.cwd)) why = TMP_RE.test(String(s.cwd)) ? '/tmp 안의 폴더라 재부팅으로 사라졌어요' : '작업 폴더가 없어요'
    else if (resume.length >= max) why = `한 번에 ${max}개까지만 다시 열어요`
    if (why) skip.push({ sid: s?.sid ?? null, why })
    else {
      resume.push(s)
      seen.add(s.conv)
    }
  }
  return { resume, skip }
}

// ---------- 모델 라우팅 (REQ-F-834): the session-only subagents a session is started with when the person turned it on ----------

/** What the main session must keep for itself: said in every worker's description, so it is not handed down. */
const ROUTING_KEEP = 'Do not use it for judgment calls, design decisions, unexplained debugging, reviews before a deploy, or anything hard to undo (security or infrastructure settings, deleting data, force pushes, permissions or keys): the main session does those itself or with an opus worker.'
const RO = 'You only read and report. Never write, edit, delete, restart, deploy or push anything.'
const COMMON = 'Report facts you checked, not guesses, briefly. Mask any secret (token, key, password) as ***. Write the report in the language the person uses.'
/**
 * The workers, in the order the settings page shows them: name, the model and effort they run with unless the
 * person chose others, and the tools they get. Explore takes the place of Claude Code's own Explore. A worker named
 * like one in the person's ~/.claude/agents wins over it for these sessions (--agents comes first).
 */
export const ROUTING_WORKERS = [
  { name: 'checker', model: 'haiku', effort: 'low', tools: ['Read', 'Grep', 'Glob', 'Bash'], description: 'Read-only checks of state, logs and files: is it running, what does the log say, what is in this file.', prompt: RO },
  { name: 'Explore', model: 'haiku', effort: 'medium', tools: ['Read', 'Grep', 'Glob', 'Bash'], description: 'Finds where things are in a codebase: files, functions, call sites, naming. Returns locations and short excerpts, not reviews.', prompt: RO },
  { name: 'researcher', model: 'sonnet', effort: 'medium', tools: ['WebSearch', 'WebFetch', 'Read', 'Grep', 'Glob', 'Bash'], description: 'Research on the web: comparing products or options, everyday questions, finding facts with their sources.', prompt: `${RO} Name the source of each fact.` },
  { name: 'ops-runner', model: 'sonnet', effort: 'low', tools: ['Read', 'Grep', 'Glob', 'Bash'], description: 'Repeated operations whose steps are already fixed: running a given script, checking that a deploy finished.', prompt: 'Run only the steps you were given, in order. Stop and report at the first failure; do not improvise fixes, delete data or change settings.' },
  { name: 'doc-writer', model: 'sonnet', effort: 'medium', tools: ['Read', 'Grep', 'Glob', 'Write', 'Edit'], description: 'Ordinary documents and summaries: notes, READMEs, write-ups of what was found.', prompt: 'Write only the files you were asked to. Do not touch code or settings.' },
  { name: 'reviewer', model: 'opus', effort: 'medium', tools: ['Read', 'Grep', 'Glob', 'Bash', 'WebFetch'], description: 'Code, security and design review; the reviewer in a review loop. Finds real problems with evidence.', prompt: `${RO} Report each problem with its file and line and why it matters.` },
]
export const ROUTING_SUBAGENT_MODEL = 'sonnet'
const ROUTING_MODEL_RE = /^[\w.[\]-]{1,60}$/
const ROUTING_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']

/**
 * The routing a session runs with, or null when it is off. Anything not as expected falls back to that worker's
 * default (the server checks too; this is what reaches the command line).
 */
export function cleanRouting(r) {
  if (!r || typeof r !== 'object' || r.on !== true) return null
  const workers = {}
  for (const w of ROUTING_WORKERS) {
    const got = r.workers?.[w.name] ?? {}
    workers[w.name] = { model: ROUTING_MODEL_RE.test(got.model ?? '') ? got.model : w.model, effort: ROUTING_EFFORTS.includes(got.effort) ? got.effort : w.effort }
  }
  return { on: true, subagentModel: ROUTING_MODEL_RE.test(r.subagentModel ?? '') ? r.subagentModel : ROUTING_SUBAGENT_MODEL, workers }
}

/** The JSON claude's --agents takes: one session-only subagent per worker. */
export function routingAgents(r) {
  const c = cleanRouting(r)
  if (!c) return null
  return Object.fromEntries(ROUTING_WORKERS.map((w) => [w.name, { description: `${w.description} ${ROUTING_KEEP}`, prompt: `${w.prompt} ${COMMON}`, tools: w.tools, model: c.workers[w.name].model, effort: c.workers[w.name].effort }]))
}

/** The rule added to the system prompt of a session with routing on; '' when it is off. */
export function routingPrompt(r) {
  const c = cleanRouting(r)
  if (!c) return ''
  const list = ROUTING_WORKERS.map((w) => `${w.name} (${c.workers[w.name].model})`).join(', ')
  return [
    `[Model routing] You are the main session: you judge and coordinate. Hand light work to the matching subagent and take back only its result: ${list}. When you hand work to another Mac with the bridge delegate tool, give it a model and an effort.`,
    'Work with a quality risk stays on opus even when handed off: design and structure decisions (effort high), debugging with an unknown cause or the same failure twice, code, security and design review and checks before a deploy, operations that are hard to undo (security or infrastructure settings, deleting data, force pushes, permissions or keys), large changes across many files, and long unattended work. When unsure, opus.',
    'When you call general-purpose, give it a model. Do not hand off what is shorter to do yourself (a file or two, one command) or a live back-and-forth with the person.',
  ].join(' ')
}

/**
 * What the shell command that starts claude gets for routing: the agents JSON read from a file by the shell (like
 * the system prompt, so the tmux command line stays short and nothing in the JSON needs quoting), and the model of
 * a subagent that names none. Both empty when routing is off: then nothing is added at all.
 */
export function routingShell(r, agentsFile) {
  const c = cleanRouting(r)
  if (!c) return { prefix: '', args: '' }
  return { prefix: `export CLAUDE_CODE_SUBAGENT_MODEL=${shq1(c.subagentModel)}; `, args: ` --agents "$(cat ${shq1(agentsFile)})"` }
}

// ---------- 세션 정리 (REQ-F-835~840) ----------
// Whether an open session's claude goes down, a stopped one is put to rest, a folder goes to the Trash, a
// transcript is offered: pure, so each boundary is tested (test/unit/tidy.test.mjs). The agent gathers the facts
// and acts; the server only applies what the agent reports.

export const DAY_MS = 86_400_000
/** How long before a session's claude is stopped it is told, and the least time from that to the stop. */
export const TIDY_NOTICE_MS = DAY_MS
/** A turn that ended this recently means the session works by itself (/loop, a scheduled wake-up): left alone. */
export const TIDY_LOOP_MS = DAY_MS
export const TIDY_MS = 3_600_000
export const TIDY_FIRST_MS = 600_000
export const TIDY_MODES = ['auto', 'suggest', 'off']
export const TIDY_DEFAULTS = Object.freeze({ mode: 'auto', idleStopDays: 3, restDays: 7, closeSuggestDays: 30, folderTrashDays: 14, transcriptDays: 30, transcriptMB: 10 })

/** The policy the server sent, with the defaults filled in for anything missing or malformed. */
export function tidyPolicyOf(p) {
  const out = { ...TIDY_DEFAULTS, mode: TIDY_MODES.includes(p?.mode) ? p.mode : TIDY_DEFAULTS.mode }
  for (const k of ['idleStopDays', 'restDays', 'closeSuggestDays', 'folderTrashDays', 'transcriptDays']) if (Number.isInteger(p?.[k]) && p[k] >= 0 && p[k] <= 3650) out[k] = p[k]
  if (Number.isFinite(p?.transcriptMB) && p.transcriptMB >= 1) out.transcriptMB = p.transcriptMB
  return out
}

const daysOf = (ms) => Math.floor(ms / DAY_MS)
const when = (t) => {
  const d = new Date(t)
  return `${d.getMonth() + 1}월 ${d.getDate()}일 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** Why a favourite is left alone by every automatic step of the tidy (REQ-F-782 rule 6, REQ-F-835 rule 3.4). */
export const TIDY_FAVORITE_WHY = '즐겨찾기라 정리하지 않음'

/**
 * Whether one of `dirs` (real paths) is the folder or sits inside it: such a folder is no tidy candidate
 * (REQ-F-837 rule 1). Used for the folders open sessions work in and those of ended favourites.
 * A session working in a parent (the home folder, ~/bridge/works…) does not hold the folders below it (1.399):
 * one session opened at ~ used to hold every folder.
 */
export const folderHeld = (dir, dirs) => dirs.some((u) => u === dir || u.startsWith(`${dir}/`))

/**
 * One open session (REQ-F-835): `{act, why, stopAt}`. act: null (not a candidate, or held: then `why`), 'suggest'
 * (suggest mode, past the days), 'notice' (tell it now), 'wait' (told, the stop is not due yet), 'stop'.
 * s: {alive, lastHumanAt, lastTurnAt, noticeAt, favorite, keepAlive, turn, waiting, delegate, locked, reportAuto, changing}.
 * `manual`: someone asked for it by hand: the days and the notice do not count, the holds that protect work do.
 */
export function idleStopWhy(s, now, policy, manual = false) {
  const p = tidyPolicyOf(policy)
  if (!manual && (p.mode === 'off' || !p.idleStopDays)) return { act: null, why: '자동 종료 꺼짐', stopAt: null }
  if (s.alive === false) return { act: null, why: manual ? '이미 claude 가 내려가 있어요' : null, stopAt: null }
  const due = s.lastHumanAt + p.idleStopDays * DAY_MS
  if (!manual && now < due - TIDY_NOTICE_MS) return { act: null, why: null, stopAt: null }
  const held = (why) => ({ act: null, why, stopAt: null })
  if (s.favorite && !manual) return held(TIDY_FAVORITE_WHY)
  if (s.keepAlive && !manual) return held('자동 종료 안 함으로 고정')
  if (s.turn) return held('작업 중')
  if (s.waiting) return held('확인을 기다리는 중')
  if (s.delegate) return held('맡긴 일을 기다리는 중')
  if (s.locked) return held('잠긴 세션')
  if (s.reportAuto) return held('자동 대응 중')
  if (s.changing) return held('바뀌는 중')
  if (manual) return { act: 'stop', why: null, stopAt: now }
  if (s.lastTurnAt && now - s.lastTurnAt < TIDY_LOOP_MS) return held('스스로 일하는 중(마지막 턴이 24시간 안)')
  if (p.mode === 'suggest') return now >= due ? { act: 'suggest', why: `사람 입력 ${daysOf(now - s.lastHumanAt)}일 없음 · 제안만`, stopAt: null } : { act: null, why: null, stopAt: null }
  // A notice from before the last input says nothing any more: told again, a full day ahead.
  if (!s.noticeAt || s.noticeAt < s.lastHumanAt) return { act: 'notice', why: null, stopAt: Math.max(due, now + TIDY_NOTICE_MS) }
  const stopAt = Math.max(due, s.noticeAt + TIDY_NOTICE_MS)
  return now >= stopAt ? { act: 'stop', why: null, stopAt } : { act: 'wait', why: `예고함 · ${when(stopAt)}에 내림`, stopAt }
}

/** What the session is told when its stop is announced, and when it is stopped (REQ-F-835 rules 4, 5). */
export const tidyNoticeText = (days, stopAt) => `💤 사람 입력이 ${days}일 없어 ${when(stopAt)}에 claude 를 내려요. 대화는 그대로 남고, 글을 보내면 이어서 열어요. 그 전에 아무 글이나 보내거나 "유지"를 누르면 취소돼요.`
export const tidyStoppedText = (days) => `💤 사람 입력이 ${days}일 없어 claude 를 내렸어요. 대화는 그대로 있고, 글을 보내면 이어서 열어요.`
/** What a session put to rest by hand is told when its claude is stopped (REQ-F-501, 1.396). */
export const restStoppedText = '💤 휴면으로 두어 claude 를 내렸어요. 대화와 폴더는 남고, 열면 이어서 시작해요.'

/** A stopped session put to rest, and one offered to be closed (REQ-F-836). s: {alive, resting, favorite, keepAlive, lastHumanAt}. */
export function restAct(s, now, policy) {
  const p = tidyPolicyOf(policy)
  if (s.favorite || s.keepAlive || p.mode === 'off') return { rest: false, close: false }
  const idle = now - s.lastHumanAt
  return { rest: s.alive === false && !s.resting && !!p.restDays && idle >= p.restDays * DAY_MS, close: !!p.closeSuggestDays && idle >= p.closeSuggestDays * DAY_MS }
}

/**
 * A folder no open session works in (REQ-F-837): `{auto, why}`. auto: it may go to the Trash by itself.
 * f: {kind: 'works'|'ended', trashWhy, repos: [{dirty, unpushed, stash, worktree}], lastAt, endedAt}.
 */
export function folderTidyWhy(f, now, policy) {
  const p = tidyPolicyOf(policy)
  const no = (why) => ({ auto: false, why })
  if (f.trashWhy) return no(f.trashWhy)
  if (f.kind !== 'works') return no('사용자 폴더라 자동으로 옮기지 않음')
  const repos = f.repos ?? []
  if (repos.some((r) => r.worktree)) return no('git worktree 가 들어 있음(머지된 worktree 정리를 쓰세요)')
  if (repos.some((r) => r.dirty)) return no('고친 것·새 파일이 남아 있음')
  const unpushed = repos.reduce((a, r) => a + (r.unpushed ?? 0), 0)
  if (unpushed) return no(`안 올린 커밋 ${unpushed}개`)
  const stash = repos.reduce((a, r) => a + (r.stash ?? 0), 0)
  if (stash) return no(`stash ${stash}개`)
  if (p.mode === 'off' || !p.folderTrashDays) return no('폴더 자동 정리 꺼짐')
  const keep = p.folderTrashDays * DAY_MS
  if (now - f.lastAt < keep) return no(`최근 ${daysOf(now - f.lastAt)}일 안에 씀`)
  if (f.endedAt && now - f.endedAt < keep) return no(`끝난 지 ${daysOf(now - f.endedAt)}일`)
  return { auto: true, why: `${p.folderTrashDays}일 넘게 안 씀 · 자동 정리 대상` }
}

/** A transcript no open session uses, offered once old and big enough (REQ-F-837 rule 5); null when not. */
export function transcriptTidyWhy(t, now, policy) {
  const p = tidyPolicyOf(policy)
  if (t.open || p.mode === 'off' || !p.transcriptDays) return null
  if (t.size < p.transcriptMB * 1024 * 1024 || now - t.lastAt < p.transcriptDays * DAY_MS) return null
  return `${daysOf(now - t.lastAt)}일 안 씀 · ${Math.round(t.size / 1024 / 1024)} MB`
}

const userText = (o) => {
  const c = o?.message?.content
  if (typeof c === 'string') return c
  if (!Array.isArray(c) || c.some((x) => x?.type === 'tool_result')) return ''
  return c.filter((x) => x?.type === 'text').map((x) => x.text ?? '').join('')
}
/** Whether a transcript line is something a person typed: not a tool result, a meta line or a command's echo. */
export function humanLine(o) {
  if (o?.type !== 'user' || o.isMeta || o.isSidechain || o.toolUseResult) return false
  const t = userText(o)
  return !!t.trim() && !/^\s*<(command-|local-command|task-notification|system-reminder)/.test(t) && !t.startsWith('Caveat:')
}

/**
 * The time of the last line in a transcript's text that `pick` accepts, reading from the end; null when none.
 * `text` is whole lines (a cut first line is skipped as unreadable). Used on chunks read backwards.
 */
export function lastLineAt(text, pick) {
  const lines = text.split('\n')
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i]
    if (!l.includes('"timestamp"')) continue
    let o
    try {
      o = JSON.parse(l)
    } catch {
      continue
    }
    if (!pick(o)) continue
    const at = Date.parse(o.timestamp)
    if (Number.isFinite(at)) return at
  }
  return null
}
export const lastHumanLine = (text) => lastLineAt(text, humanLine)
export const lastTurnLine = (text) => lastLineAt(text, (o) => o?.type === 'assistant')
export const lastAnyLine = (text) => lastLineAt(text, () => true)

/**
 * 공유 디스크 (REQ-F-883): throws unless `root` is a folder on this Mac and `cwd` is it or under it. The shared folder
 * is never made: a disk that is not mounted is refused, not answered with a local folder of the same name.
 * Compared by real paths (1.476): a link on the way (`<root>/group` → elsewhere) is followed, so a folder that would be
 * made outside is refused before anything is made. A folder not made yet is judged by the nearest folder that is there.
 * Returns the shared folder's real path, for `sharedMake` and `sharedInside`.
 */
export function sharedRootCheck(root, cwd, expandHome) {
  const r = expandHome(String(root)).replace(/(.)\/+$/, '$1')
  if (!path.isAbsolute(r)) throw new Error(`공유 폴더는 / 또는 ~ 로 시작하는 경로여야 합니다: ${root}`)
  let dir = false
  try {
    dir = fs.statSync(r).isDirectory()
  } catch {}
  if (!dir) throw new Error(`공유 폴더가 이 맥에 없어요: ${r}. 공유 디스크가 연결(마운트)돼 있는지 확인하세요`)
  const w = path.resolve(expandHome(String(cwd || '~')))
  if (!underDir(r, w)) throw new Error(`작업 폴더가 공유 폴더 밖이에요: ${w}`)
  const real = fs.realpathSync.native(r)
  const planned = plannedReal(w)
  if (!underDir(real, planned)) throw new Error(`작업 폴더가 공유 폴더 밖이에요: ${planned}`)
  return real
}

const underDir = (r, d) => d === r || d.startsWith(r === '/' ? '/' : `${r}/`)

/**
 * The real path `p` has or will have once made: the nearest folder on the way that is there, resolved, then the
 * names after it. A name that is there but cannot be followed (a link to nothing) is refused: making through it
 * would land wherever it points.
 */
export function plannedReal(p) {
  let head = path.resolve(p)
  const rest = []
  for (;;) {
    try {
      return path.join(fs.realpathSync.native(head), ...rest)
    } catch (e) {
      if (e.code !== 'ENOENT') throw new Error(`작업 폴더를 확인하지 못했어요: ${head} (${e.code})`)
    }
    let there = false
    try {
      fs.lstatSync(head)
      there = true
    } catch {}
    if (there) throw new Error(`작업 폴더 경로에 따라갈 수 없는 링크가 있어요: ${head}`)
    const up = path.dirname(head)
    if (up === head) throw new Error(`작업 폴더를 확인하지 못했어요: ${p}`)
    rest.unshift(path.basename(head))
    head = up
  }
}

/** Throws unless `dir`'s real path is under the shared folder's real path `realRoot`; returns that real path. */
export function sharedInside(realRoot, dir) {
  const real = fs.realpathSync.native(dir)
  if (!underDir(realRoot, real)) throw new Error(`작업 폴더가 공유 폴더 밖이에요: ${real}`)
  return real
}

/**
 * Makes `want` under the shared folder one name at a time, checking the real path of each parent before and of each
 * new folder after, so a link put on the way between the check and the making is caught at the next name.
 */
export function sharedMake(realRoot, want) {
  const missing = []
  let head = path.resolve(want)
  for (;;) {
    try {
      fs.lstatSync(head)
      break
    } catch {}
    missing.unshift(head)
    const up = path.dirname(head)
    if (up === head) break
    head = up
  }
  for (const d of missing) {
    sharedInside(realRoot, path.dirname(d))
    try {
      fs.mkdirSync(d)
    } catch (e) {
      if (e.code !== 'EEXIST') throw e
    }
    sharedInside(realRoot, d)
  }
}

// What this Mac drew for a snapshot is kept on its own disk
// (~/.claude-bridge/cache/snapshots, never on the server), so the same address shows at once the next time while it
// is drawn again; and a snapshot goes out in pieces of about SNAP_PIECE characters, each sealed on its own, so the
// phone starts drawing on the first and the server passes on pieces it cannot open, one at a time.

/** About how much of a snapshot one piece holds (characters of the payload). */
// 128 K characters: sealed (JSON twice, base64) a piece of quotes or Korean stays under the server's 1 MiB.
export const SNAP_PIECE = 128 * 1024
/** The most pieces one drawing goes out in: a bigger payload is refused (the server's own limit is above two of these). */
export const SNAP_PIECES_MAX = 240
export const SNAP_CACHE_DAYS = 7
export const SNAP_CACHE_MB = 200

/** agent.json's `snapshotCache`: {days, mb} within bounds, or null when it is false (no cache). */
export function snapCacheOf(config) {
  const v = config?.snapshotCache
  if (v === false) return null
  const o = v && typeof v === 'object' ? v : {}
  const num = (x, d, lo, hi) => (Number.isFinite(x) && x >= lo && x <= hi ? x : d)
  return { days: num(o.days, SNAP_CACHE_DAYS, 0.01, 365), mb: num(o.mb, SNAP_CACHE_MB, 1, 100_000) }
}

/**
 * The file name an address is kept under: never the address itself. With salt (1.527, this Mac's own random key,
 * SnapCache.salt), an HMAC, so the names in a folder listing do not tell which addresses were seen; without, the
 * plain hash of 1.526 (tests).
 */
export const snapKey = (url, salt) => (salt ? crypto.createHmac('sha256', salt).update(`cb-snapshot|${url}`, 'utf8').digest('hex') : crypto.createHash('sha256').update(`cb-snapshot|${url}`, 'utf8').digest('hex'))

/** The salt file's name in the folder. */
export const SNAP_SALT = 'salt'

/**
 * Empties the kept drawings' folder (1.527: snapshotCache turned off). Only what is in it, never through a link:
 * rmSync removes a link, not what it points at. {removed}.
 */
export function clearSnapCache(dir) {
  let names
  try {
    names = fs.readdirSync(dir)
  } catch {
    return { removed: 0 }
  }
  let removed = 0
  for (const n of names) {
    try {
      fs.rmSync(path.join(dir, n), { recursive: true, force: true })
      removed++
    } catch {}
  }
  return { removed }
}

/** A log line of a snapshot with its addresses taken out (REQ-S-111 (5)): a Mac that does not seal sends its log plain. */
export const snapLogText = (text) =>
  String(text)
    .replace(/\b(?:https?|wss?|ftp|file|data|blob):[^\s'"<>]+/gi, '(주소)')
    .replace(/(^|[\s("'=])\/\/[^\s'"<>]+/g, '$1(주소)')
    .replace(/\[[0-9a-f:.]+\]|\b\d{1,3}(?:\.\d{1,3}){3}\b/gi, '(주소)')
    // A name with a dot (wiki.corp.example), not a call of the scripts (page.goto, net::ERR_…).
    .replace(/\b(?!(?:page|task|window|document|location|net|ego|node|e)\.)[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z][a-z0-9-]{1,62}\b/gi, '(주소)')

/**
 * The payload a drawing goes out as: one line of what the page is (its addresses, width, how it was drawn, when,
 * its big pictures' sizes and its style sheets, `hl` the length of its HTML), the HTML itself, then a line of its
 * pictures. The phone can draw from the first line and the start of the HTML; the pictures come last.
 */
export function snapPayload(s) {
  const html = String(s.html ?? '')
  const head = { url: s.url, asked: s.asked ?? s.url, width: s.width || 0, via: s.via ?? '', at: s.at || 0, big: s.big ?? {}, css: s.css ?? {}, hl: html.length }
  return `${JSON.stringify(head)}\n${html}\n${JSON.stringify(s.images ?? {})}`
}

/** The payload read back (tests; the phone has its own): {head, html, images} or null. */
export function snapUnpayload(p) {
  const i = p.indexOf('\n')
  if (i < 0) return null
  try {
    const head = JSON.parse(p.slice(0, i))
    const html = p.slice(i + 1, i + 1 + head.hl)
    if (p[i + 1 + head.hl] !== '\n') return null
    return { head, html, images: JSON.parse(p.slice(i + 2 + head.hl)) }
  } catch {
    return null
  }
}

/**
 * The pieces of one drawing (gen 0: the kept one, 1: drawn now) of request rid for session sid, as the JSON texts
 * that go out (sealed each by the caller). Every piece names the session, the request, the drawing, its number and
 * how many there are; the last also the SHA-256 of the whole payload (UTF-8), so a piece changed, dropped, repeated
 * or moved is seen.
 */
export function snapPieces({ sid, rid, gen, payload, size = SNAP_PIECE }) {
  const of = Math.max(1, Math.ceil(payload.length / size))
  if (of > SNAP_PIECES_MAX) throw new Error('페이지가 너무 커서 스냅샷으로 못 보내요')
  const hash = crypto.createHash('sha256').update(payload, 'utf8').digest('hex')
  const out = []
  for (let n = 0; n < of; n++) {
    const body = payload.slice(n * size, (n + 1) * size)
    out.push(JSON.stringify({ kind: 'snappart', sid, rid, gen, n, of, ...(n === of - 1 ? { hash } : {}), body }))
  }
  return out
}

/**
 * The kept drawings: one file per page (<key of its final address>.json, 0600, in a 0700 folder), written to a
 * temporary name and renamed so a Mac that stops half way leaves no broken one; a small `<key of the address
 * asked>.alias` names it when the page moved on (a redirect). mtime is when it was drawn (it goes after `days`),
 * atime when it was last shown (the least shown go first past `mb`).
 */
export class SnapCache {
  constructor(dir, { days = SNAP_CACHE_DAYS, mb = SNAP_CACHE_MB, now = Date.now } = {}) {
    Object.assign(this, { dir, days, mb, now })
  }
  ensure() {
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    fs.chmodSync(this.dir, 0o700)
  }
  fileOf(key) {
    return path.join(this.dir, `${key}.json`)
  }
  /**
   * This Mac's key for the file names (0600, made the first time). A new one makes the names before it useless:
   * those files go at once (1.526's plain hashes among them).
   */
  salt() {
    if (this.saltKey) return this.saltKey
    const f = path.join(this.dir, SNAP_SALT)
    try {
      const v = fs.readFileSync(f, 'utf8').trim()
      if (/^[0-9a-f]{64}$/.test(v)) return (this.saltKey = v)
    } catch {}
    this.ensure()
    clearSnapCache(this.dir)
    const v = crypto.randomBytes(32).toString('hex')
    const tmp = `${f}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`
    fs.writeFileSync(tmp, v, { mode: 0o600 })
    fs.renameSync(tmp, f)
    return (this.saltKey = v)
  }
  /** A name's key, salted; null when there is no salt yet (nothing kept). */
  keyOf(url, make = false) {
    if (!make && !fs.existsSync(path.join(this.dir, SNAP_SALT))) return null
    return snapKey(url, this.salt())
  }
  /** The kept drawing of url (the address asked, or a final one): {url, asked, html, images, css, big, width, via, at} or null. */
  get(url) {
    let key = this.keyOf(url)
    if (!key) return null
    if (!fs.existsSync(this.fileOf(key))) {
      try {
        key = fs.readFileSync(path.join(this.dir, `${key}.alias`), 'utf8').trim()
      } catch {
        return null
      }
      if (!/^[0-9a-f]{64}$/.test(key)) return null
    }
    const f = this.fileOf(key)
    try {
      const st = fs.statSync(f)
      if (this.now() - st.mtimeMs > this.days * DAY_MS) return null
      const v = JSON.parse(fs.readFileSync(f, 'utf8'))
      if (!v || typeof v.html !== 'string' || typeof v.url !== 'string') return null
      fs.utimesSync(f, new Date(this.now()), st.mtime)
      return v
    } catch {
      return null
    }
  }
  /** Keeps a drawing (asked: the address asked for; s.url its final one), then tidies. */
  put(asked, s) {
    this.ensure()
    const key = this.keyOf(s.url, true)
    const at = this.now()
    const text = JSON.stringify({ url: s.url, asked, html: s.html, images: s.images ?? {}, css: s.css ?? {}, big: s.big ?? {}, width: s.width || 0, via: s.via ?? '', at })
    const write = (file, data) => {
      const tmp = `${file}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`
      fs.writeFileSync(tmp, data, { mode: 0o600 })
      fs.renameSync(tmp, file)
    }
    write(this.fileOf(key), text)
    const t = new Date(at)
    fs.utimesSync(this.fileOf(key), t, t)
    if (asked !== s.url) write(path.join(this.dir, `${this.keyOf(asked, true)}.alias`), key)
    this.prune()
  }
  /** Goes over the folder: drawings older than `days` and, past `mb` in all, the least lately shown; what is left half written; names of what is gone. */
  prune() {
    let names
    try {
      names = fs.readdirSync(this.dir)
    } catch {
      return { removed: 0, bytes: 0 }
    }
    const now = this.now()
    let removed = 0
    const rm = (n) => {
      try {
        fs.rmSync(path.join(this.dir, n), { force: true })
        removed++
      } catch {}
    }
    const pages = []
    for (const n of names) {
      let st
      try {
        st = fs.lstatSync(path.join(this.dir, n))
      } catch {
        continue
      }
      if (!st.isFile()) continue
      if (/\.tmp-/.test(n)) {
        if (now - st.mtimeMs > 3_600_000) rm(n)
      } else if (/^[0-9a-f]{64}\.json$/.test(n)) {
        if (now - st.mtimeMs > this.days * DAY_MS) rm(n)
        else pages.push({ n, size: st.size, used: Math.max(st.atimeMs, st.mtimeMs) })
      } else if (n !== SNAP_SALT && !/^[0-9a-f]{64}\.alias$/.test(n)) rm(n)
    }
    pages.sort((a, b) => a.used - b.used)
    let total = pages.reduce((s, p) => s + p.size, 0)
    const max = this.mb * 1024 * 1024
    while (total > max && pages.length) {
      const p = pages.shift()
      rm(p.n)
      total -= p.size
    }
    // An alias whose page is gone goes too.
    const kept = new Set(pages.map((p) => p.n.slice(0, 64)))
    for (const n of names)
      if (/^[0-9a-f]{64}\.alias$/.test(n)) {
        let to = ''
        try {
          to = fs.readFileSync(path.join(this.dir, n), 'utf8').trim()
        } catch {}
        if (!kept.has(to)) rm(n)
      }
    return { removed, bytes: total }
  }
}

// 내부 주소 막기 (REQ-S-111, 1.527): a snapshot is drawn by this Mac's browser, signed in where the person is, so an
// address a page leads to must not reach this Mac or its network: not by its name, not by what the name resolves to,
// not through a redirect, and not through the sheets and pictures read here. The check is made where the connection
// is made (a lookup that refuses), so a name that answers one address to the check and another to the connection
// (DNS rebinding) does not get through either.

export const PRIVATE_WHY = '내부 주소라 열지 않았어요'

const V4_BLOCKED = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
]
const v4Num = (s) => {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s)
  if (!m) return null
  const p = m.slice(1).map(Number)
  return p.some((x) => x > 255) ? null : ((p[0] * 256 + p[1]) * 256 + p[2]) * 256 + p[3]
}
const v4Blocked = (n) => V4_BLOCKED.some(([base, bits]) => Math.floor(n / 2 ** (32 - bits)) === Math.floor(v4Num(base) / 2 ** (32 - bits)))

/** An IPv6 address as its 8 groups (an IPv4 tail taken in), or null. */
function v6Groups(s) {
  let h = String(s).toLowerCase().replace(/^\[|\]$/g, '').replace(/%.*$/, '')
  const tail = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(h)
  if (tail) {
    const n = v4Num(tail[2])
    if (n === null) return null
    h = `${tail[1]}${Math.floor(n / 65536).toString(16)}:${(n % 65536).toString(16)}`
  }
  const halves = h.split('::')
  if (halves.length > 2) return null
  const part = (x) => (x ? x.split(':') : [])
  const a = part(halves[0])
  const b = halves.length === 2 ? part(halves[1]) : []
  const fill = 8 - a.length - b.length
  if (halves.length === 2 ? fill < 1 : fill !== 0) return null
  const all = [...a, ...Array(halves.length === 2 ? fill : 0).fill('0'), ...b]
  if (all.length !== 8 || !all.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return null
  return all.map((g) => parseInt(g, 16))
}

/**
 * Whether ip (v4 or v6) is of this Mac or a network of its own: loopback, private, link-local, CGNAT (100.64/10),
 * benchmarking (198.18/15), multicast, reserved, ULA (fc00::/7), site-local (fec0::/10), and an IPv4 inside IPv6
 * (mapped, compatible, NAT64 64:ff9b::/96, 6to4) judged as that IPv4. Not an address: true (refused).
 */
export function blockedIp(ip) {
  const s = String(ip ?? '')
  const n4 = v4Num(s)
  if (n4 !== null) return v4Blocked(n4)
  const g = v6Groups(s)
  if (!g) return true
  const v4 = (hi, lo) => v4Blocked(hi * 65536 + lo)
  const zero = (from, to) => g.slice(from, to).every((x) => x === 0)
  if (zero(0, 8) || (zero(0, 7) && g[7] === 1)) return true
  if (zero(0, 5) && (g[5] === 0xffff || g[5] === 0)) return v4(g[6], g[7])
  if (zero(0, 4) && g[4] === 0xffff && g[5] === 0) return v4(g[6], g[7])
  if (g[0] === 0x64 && g[1] === 0xff9b) return zero(2, 6) ? v4(g[6], g[7]) : true
  if (g[0] === 0x2002) return v4(g[1], g[2])
  if (g[0] === 0x100 && zero(1, 4)) return true
  return (g[0] & 0xfe00) === 0xfc00 || (g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xffc0) === 0xfec0 || (g[0] & 0xff00) === 0xff00
}

/** Names that are of a home or an office network by their shape, or that name an address inside them (nip.io and the like). */
const PRIVATE_SUFFIX = /(^|\.)(localhost|local|localdomain|internal|intranet|lan|home\.arpa|nip\.io|sslip\.io|xip\.io|traefik\.me|localtest\.me|lvh\.me|vcap\.me|localho\.st)$/
/** Whether a host name (not an address) is a network's own by its shape: one label (the search domain makes it one), or PRIVATE_SUFFIX. */
export function blockedName(host) {
  const h = String(host ?? '').toLowerCase().replace(/\.$/, '')
  return !h || !h.includes('.') || PRIVATE_SUFFIX.test(h)
}

/**
 * IPv4 ranges allowNets never opens, whatever is written: this Mac itself (0/8, 127/8) and link-local (169.254/16, where
 * a cloud's metadata answers). A range touching one of them is dropped whole.
 */
const NETS_NEVER = [
  ['0.0.0.0', 8],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
]
const netOf = (base, bits) => Math.floor(v4Num(base) / 2 ** (32 - bits))
const netsMeet = ([a, ab], [b, bb]) => {
  const bits = Math.min(ab, bb)
  return Math.floor(v4Num(a) / 2 ** (32 - bits)) === Math.floor(v4Num(b) / 2 ** (32 - bits))
}

/**
 * agent.json's `snapshotGuard` (1.527): {on, allow, nets}. false turns the check off; {allow: ["wiki.corp.example",
 * "*.corp.example"]} lets those names through (a company's own pages, drawn on purpose). {allowNets: ["100.64.0.0/10"]}
 * (1.548) lets a name through when every address it resolves to is blocked only by being in one of those IPv4 ranges:
 * for a network whose DNS answers public sites with such addresses. /8 or narrower, at most 20, never NETS_NEVER;
 * an address written in the page's address (not a name) is judged the same way. Anything else: on, none allowed.
 */
export function snapGuardOf(config) {
  const v = config?.snapshotGuard
  if (v === false) return { on: false, allow: [], nets: [] }
  const list = v && typeof v === 'object' && Array.isArray(v.allow) ? v.allow : []
  const allow = list
    .filter((x) => typeof x === 'string')
    .map((x) => x.trim().toLowerCase().replace(/\.$/, ''))
    .filter((x) => /^(\*\.)?[a-z0-9.-]+$/.test(x) && x.length <= 253)
    .slice(0, 100)
  const nets = (v && typeof v === 'object' && Array.isArray(v.allowNets) ? v.allowNets : [])
    .map((x) => (typeof x === 'string' ? /^\s*(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})\s*$/.exec(x) : null))
    .filter((m) => m && v4Num(m[1]) !== null && Number(m[2]) >= 8 && Number(m[2]) <= 32)
    .map((m) => {
      const bits = Number(m[2])
      const n = netOf(m[1], bits) * 2 ** (32 - bits)
      return [[Math.floor(n / 16777216), Math.floor(n / 65536) % 256, Math.floor(n / 256) % 256, n % 256].join('.'), bits]
    })
    .filter((net) => !NETS_NEVER.some((never) => netsMeet(net, never)))
    .slice(0, 20)
  return { on: true, allow, nets }
}

/**
 * blockedIp, less what the guard's allowNets opens: an IPv4 address (or one mapped into IPv6) inside one of them.
 * The ego script carries this too (egoGuardScript), so keep it to v4Num, v6Groups and blockedIp.
 */
export function guardBlocks(ip, guard) {
  if (!blockedIp(ip)) return false
  const nets = guard?.nets ?? []
  if (!nets.length) return true
  let n = v4Num(String(ip ?? ''))
  if (n === null) {
    const g = v6Groups(String(ip ?? ''))
    if (g && g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) n = g[6] * 65536 + g[7]
  }
  if (n === null) return true
  return !nets.some(([base, bits]) => Math.floor(n / 2 ** (32 - bits)) === Math.floor(v4Num(base) / 2 ** (32 - bits)))
}
const allowedHost = (host, allow) => {
  const h = String(host).toLowerCase().replace(/\.$/, '')
  return allow.some((a) => (a.startsWith('*.') ? h.endsWith(a.slice(1)) && h.length > a.length - 1 : h === a))
}

/** A refusal of the check: code CB_PRIVATE, message PRIVATE_WHY. */
const privateError = () => Object.assign(new Error(PRIVATE_WHY), { code: 'CB_PRIVATE' })

/**
 * dns.lookup that refuses a name resolving to any blockedIp (for http.request and net.connect, so the address checked is
 * the one connected to). guard {on, allow}; an allowed name is not checked.
 */
export function guardLookup(guard, lookup = dns.lookup) {
  return (host, options, cb) => {
    if (typeof options === 'function') [cb, options] = [options, {}]
    const opts = typeof options === 'number' ? { family: options } : (options ?? {})
    lookup(host, { ...opts, all: true }, (err, list) => {
      if (err) return cb(err)
      if (guard.on && !allowedHost(host, guard.allow) && (!list.length || list.some((a) => guardBlocks(a.address, guard)))) return cb(privateError())
      if (opts.all) return cb(null, list)
      cb(null, list[0].address, list[0].family)
    })
  }
}

/**
 * Why url may not be opened for a snapshot, or '' (1.527): not http(s); this site's own origin (own, always); then,
 * with the check on and the name not allowed, an address that is blockedIp, a name that is blockedName, or a name that
 * resolves to a blockedIp.
 */
export async function urlRefusal(url, { guard, own = [], lookup = dns.lookup }) {
  let u
  try {
    u = new URL(url)
  } catch {
    return 'http(s) 주소만 스냅샷으로 열 수 있어요'
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return 'http(s) 주소만 스냅샷으로 열 수 있어요'
  if (own.includes(u.origin)) return '이 사이트 주소는 스냅샷으로 열지 않아요'
  if (!guard.on || allowedHost(u.hostname, guard.allow)) return ''
  const host = u.hostname.replace(/^\[|\]$/g, '')
  if (net.isIP(host)) return guardBlocks(host, guard) ? PRIVATE_WHY : ''
  if (blockedName(host)) return PRIVATE_WHY
  try {
    await new Promise((ok, no) => guardLookup(guard, lookup)(host, {}, (e) => (e ? no(e) : ok())))
  } catch (e) {
    return e.code === 'CB_PRIVATE' ? PRIVATE_WHY : ''
  }
  return ''
}

/**
 * A GET for a snapshot's sheet or picture (1.527, was fetch with redirect: 'follow'): every hop (5 at most) checked
 * by urlRefusal, connected through guardLookup, the body undone of gzip/deflate/br and cut at max bytes.
 * {ok, status, type, url, body} or a throw (PRIVATE_WHY among them).
 */
export async function guardedGet(url, { headers = {}, ms = 8000, max = 16 * 1024 * 1024, guard, own = [], lookup = dns.lookup }) {
  const until = Date.now() + ms
  let at = String(url)
  for (let hop = 0; hop <= 5; hop++) {
    const why = await urlRefusal(at, { guard, own, lookup })
    if (why) throw Object.assign(new Error(why), { code: why === PRIVATE_WHY ? 'CB_PRIVATE' : 'CB_REFUSED' })
    const u = new URL(at)
    const r = await new Promise((resolve, reject) => {
      const left = until - Date.now()
      if (left <= 0) return reject(new Error('시간이 지났어요'))
      const req = (u.protocol === 'https:' ? https : http).request(u, { method: 'GET', headers: { ...headers, 'accept-encoding': 'gzip, deflate, br' }, lookup: guardLookup(guard, lookup), timeout: left }, resolve)
      req.on('timeout', () => req.destroy(new Error('시간이 지났어요')))
      req.on('error', reject)
      req.end()
    })
    const loc = r.headers.location
    if (r.statusCode >= 300 && r.statusCode < 400 && loc) {
      r.resume()
      at = new URL(loc, at).href
      continue
    }
    const enc = String(r.headers['content-encoding'] ?? '').trim().toLowerCase()
    const dec = enc === 'gzip' ? zlib.createGunzip() : enc === 'deflate' ? zlib.createInflate() : enc === 'br' ? zlib.createBrotliDecompress() : null
    // pipeline, not pipe: the response cut (a timeout, the server gone) ends the decoder too, so nothing waits for good.
    const stream = dec ? pipeline(r, dec, () => {}) : r
    const end = (err) => (r.destroy(err), dec?.destroy(err))
    r.on('aborted', () => end(new Error('응답이 끊겼어요')))
    const chunks = []
    let size = 0
    const timer = setTimeout(() => end(new Error('시간이 지났어요')), Math.max(1, until - Date.now()))
    try {
      for await (const c of stream) {
        size += c.length
        if (size > max) {
          end()
          throw new Error('너무 커요')
        }
        chunks.push(c)
      }
    } finally {
      clearTimeout(timer)
    }
    const type = String(r.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase()
    return { ok: r.statusCode >= 200 && r.statusCode < 300, status: r.statusCode, type, url: at, body: Buffer.concat(chunks) }
  }
  throw new Error('넘겨주기가 너무 많아요')
}

/**
 * A proxy on 127.0.0.1 for the headless Chrome a snapshot is drawn in (1.527): every request it makes (the page,
 * each redirect, its sheets, pictures, scripts, sockets) comes here, is checked by urlRefusal and is connected through
 * guardLookup, so nothing of this Mac's network is reached. `refused` counts what was turned away. Chrome must be
 * started with --proxy-server and --proxy-bypass-list=<-loopback> (else it goes to localhost by itself).
 */
export function snapProxy({ guard, own = [], lookup = dns.lookup }) {
  const state = { refused: 0, port: 0 }
  const look = guardLookup(guard, lookup)
  const server = http.createServer(async (req, res) => {
    try {
      await pass(req, res)
    } catch {
      // Never up to the agent: one odd request must not end it.
      if (!res.headersSent) res.writeHead(400)
      res.end()
    }
  })
  const pass = async (req, res) => {
    // Only plain http comes as a request (https goes through CONNECT).
    if (!/^http:\/\//i.test(String(req.url))) {
      res.writeHead(400)
      return res.end()
    }
    const why = await urlRefusal(req.url, { guard, own, lookup })
    if (why) {
      state.refused++
      res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' })
      return res.end(why)
    }
    const u = new URL(req.url)
    const headers = { ...req.headers }
    delete headers['proxy-connection']
    delete headers['proxy-authorization']
    const up = http.request(u, { method: req.method, headers, lookup: look }, (r) => {
      res.writeHead(r.statusCode ?? 502, r.headers)
      r.pipe(res)
    })
    up.on('error', (e) => {
      if (e.code === 'CB_PRIVATE') state.refused++
      if (!res.headersSent) res.writeHead(e.code === 'CB_PRIVATE' ? 403 : 502)
      res.end()
    })
    req.pipe(up)
  }
  server.on('clientError', (e, sock) => sock.destroy())
  server.on('connect', async (req, sock, head) => {
    sock.on('error', () => {})
    const m = /^([^:]+|\[[^\]]+\]):(\d{1,5})$/.exec(String(req.url))
    const port = m ? Number(m[2]) : 0
    const why = m && port > 0 && port < 65536 ? await urlRefusal(`https://${m[1]}:${port}/`, { guard, own, lookup }) : PRIVATE_WHY
    if (why) {
      state.refused++
      return sock.end('HTTP/1.1 403 Forbidden\r\n\r\n')
    }
    let up
    try {
      up = net.connect({ host: m[1].replace(/^\[|\]$/g, ''), port, lookup: look })
    } catch {
      return sock.end('HTTP/1.1 400 Bad Request\r\n\r\n')
    }
    up.on('connect', () => {
      sock.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      if (head?.length) up.write(head)
      up.pipe(sock)
      sock.pipe(up)
    })
    up.on('error', (e) => {
      if (e.code === 'CB_PRIVATE') state.refused++
      sock.end('HTTP/1.1 502 Bad Gateway\r\n\r\n')
    })
  })
  return new Promise((resolve, reject) => {
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      state.port = server.address().port
      resolve({
        state,
        get port() {
          return state.port
        },
        close: () => new Promise((done) => (server.closeAllConnections?.(), server.close(() => done()))),
      })
    })
  })
}

/**
 * Whether a page Chrome dumped is not the page: Chrome's own error page (a CONNECT refused), or the proxy's refusal
 * shown as the page (a plain http request refused: Chrome draws the 403's text).
 */
export const chromeErrorPage = (html) => {
  const h = String(html).slice(0, 200_000)
  return /<body[^>]*class="[^"]*\bneterror\b|id="main-frame-error"/.test(h) || new RegExp(`<body><pre[^>]*>${PRIVATE_WHY}</pre></body>`).test(h)
}

/** How often the ego script asks for the requests it holds (ego has no event listener, only page.events()). */
export const EGO_GUARD_POLL_MS = 15
/**
 * The part of the ego script that keeps the page off this Mac's network (1.527): every document request of the page
 * (the address, each redirect, a frame, a move made by script) is held (CDP Fetch, resourceType Document) and judged
 * as urlRefusal does (own origin; then, with the check on and the name not allowed, blockedIp, blockedName, and what
 * the name resolves to when node:dns is there), then let go or failed (BlockedByClient). guardPages(page) starts it
 * and gives the stop: it fails whatever is still held, then turns Fetch off. refused: {why, n}.
 */
export function egoGuardScript(guard, own) {
  return `const V4_BLOCKED = ${JSON.stringify(V4_BLOCKED)}
const v4Num = ${v4Num.toString()}
const v4Blocked = ${v4Blocked.toString()}
${v6Groups.toString()}
${blockedIp.toString()}
${guardBlocks.toString()}
const PRIVATE_SUFFIX = ${PRIVATE_SUFFIX.toString()}
${blockedName.toString()}
const allowedHost = ${allowedHost.toString()}
const PRIVATE_WHY = ${JSON.stringify(PRIVATE_WHY)}
const guard = ${JSON.stringify({ on: !!guard.on, allow: guard.allow ?? [], nets: guard.nets ?? [] })}
const own = ${JSON.stringify(own)}
const refused = { why: "", n: 0 }
let lookupAll = null
// A test hands its own resolver (CB_LOOKUP_ALL, a parameter of the function it builds); ego has none and uses node:dns.
if (typeof CB_LOOKUP_ALL === "function") lookupAll = CB_LOOKUP_ALL
else try { const d = await import("node:dns"); lookupAll = (h) => d.promises.lookup(h, { all: true }) } catch {}
const judge = async (href) => {
  let u
  try { u = new URL(href) } catch { return "" }
  if (u.protocol !== "http:" && u.protocol !== "https:") return ""
  if (own.includes(u.origin)) return "이 사이트 주소는 스냅샷으로 열지 않아요"
  if (!guard.on || allowedHost(u.hostname, guard.allow)) return ""
  const host = u.hostname.replace(/^\\[|\\]$/g, "")
  if (/^[0-9.]+$/.test(host) || host.includes(":")) return guardBlocks(host, guard) ? PRIVATE_WHY : ""
  if (blockedName(host)) return PRIVATE_WHY
  if (lookupAll) {
    try { const list = await lookupAll(host); if (!list.length || list.some((a) => guardBlocks(a.address, guard))) return PRIVATE_WHY } catch {}
  }
  return ""
}
const verdicts = new Map()
// One verdict per origin (a page asks for many things of the same few): a promise, so requests at once share it.
const judgeOnce = (href) => {
  let k
  try { k = new URL(href).origin } catch { return Promise.resolve("") }
  if (!verdicts.has(k)) verdicts.set(k, judge(href))
  return verdicts.get(k)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
// A call of ego that does not answer within ms (a page stuck in a loop) is given up on.
// Its timer is cleared once p answers: a timer left behind keeps ego's node running (15 s more per snapshot, seen).
const within = (p, ms) => {
  let t
  const late = new Promise((_, no) => { t = setTimeout(() => no(new Error("ego 가 답하지 않아요")), Math.max(50, ms)) })
  return Promise.race([p, late]).finally(() => clearTimeout(t))
}
// ego 0.6.2.9 runs a page's commands one at a time (seen on creco-macmini): a command sent while the page's document
// request is held here (page.goto, Page.navigate, even Runtime.evaluate while it moves) waits for that request, and
// so does everything after it, page.events() too. So while a page moves, only page.events() and the answers to held
// requests (they return at once) are sent, by one reader at a time.
const guardPages = async (page) => {
  try { await within(page.events(), 3000) } catch {}
  // The page's own frame: only its document being refused fails the snapshot (a frame refused is counted).
  let top = ""
  try { top = (await page.cdp("Page.getFrameTree")).frameTree.frame.id || "" } catch {}
  try { await page.cdp("Page.enable") } catch {}
  const patterns = (all) => [all ? { urlPattern: "*", requestStage: "Request" } : { urlPattern: "*", resourceType: "Document", requestStage: "Request" }]
  // Every request while the page loads and goes quiet (pictures, scripts, fetch too: the browser is signed in).
  await page.cdp("Fetch.enable", { patterns: patterns(true) })
  let going = true
  let busy = false
  const seen = { navigated: false, loaded: false, url: "", last: Date.now() }
  const settle = (e, fail) => {
    const id = e.params.requestId
    return (fail ? page.cdp("Fetch.failRequest", { requestId: id, errorReason: "BlockedByClient" }) : page.cdp("Fetch.continueRequest", { requestId: id })).catch(() => {})
  }
  const take = async (failAll, ms = 5000) => {
    let evs = []
    try { evs = await within(page.events(), ms) } catch {}
    await Promise.all((evs || []).map(async (e) => {
      if (!e || !e.params) return
      if (e.method === "Page.frameNavigated" && e.params.frame && !e.params.frame.parentId) {
        seen.navigated = true
        seen.url = e.params.frame.unreachableUrl ? "chrome-error:" : String(e.params.frame.url || "")
        if (e.params.frame.id) top = e.params.frame.id
        return
      }
      // A load before the page moved is the page before it (ego's new tab page).
      if (e.method === "Page.loadEventFired") { if (seen.navigated) seen.loaded = true; return }
      if (e.method !== "Fetch.requestPaused") return
      seen.last = Date.now()
      const p = e.params
      const main = p.resourceType === "Document" && (!top || !p.frameId || p.frameId === top)
      const why = failAll ? PRIVATE_WHY : await judgeOnce(p.request && p.request.url)
      if (why) { refused.n++; if (!failAll && main) refused.why ||= why }
      await settle(e, !!why)
    }))
  }
  const pump = (async () => { while (going) { if (!busy) await take(false); await sleep(${EGO_GUARD_POLL_MS}) } })()
  // Opens url: the move is started by a script that returns at once (not page.goto or Page.navigate, which wait for
  // the held request), then only page.events() is read until the page's own frame has moved and loaded.
  const open = async (url, ms) => {
    const until = Date.now() + ms
    busy = true
    try {
      await within(page.cdp("Runtime.evaluate", { expression: "setTimeout(() => { location.href = " + JSON.stringify(url) + " }, 0)" }), ms)
      for (;;) {
        await take(false, until - Date.now())
        if (refused.why) throw new Error(refused.why)
        if (seen.loaded) {
          if (/^chrome-error:/.test(seen.url)) throw new Error("page.goto: 페이지를 열지 못했어요")
          return
        }
        if (Date.now() > until) throw new Error("page.goto timed out after " + ms + "ms")
        await sleep(${EGO_GUARD_POLL_MS})
      }
    } finally {
      busy = false
    }
  }
  // Waits until no request has come for quietMs (the page has gone quiet), ms at most, judging what comes.
  const quiet = async (quietMs, ms) => {
    const until = Date.now() + ms
    busy = true
    try {
      seen.last = Date.now()
      while (Date.now() < until && Date.now() - seen.last < quietMs) {
        await take(false, until - Date.now())
        await sleep(${EGO_GUARD_POLL_MS})
      }
    } finally {
      busy = false
    }
  }
  // Before the page is read by ego's own calls: its documents alone are held from then on.
  const narrow = async () => {
    busy = true
    try {
      await take(false)
      await page.cdp("Fetch.enable", { patterns: patterns(false) }).catch(() => {})
      await take(false)
    } finally {
      busy = false
    }
  }
  const stop = async () => {
    going = false
    await pump
    await take(true, 3000)
    await page.cdp("Fetch.disable").catch(() => {})
  }
  return { open, quiet, narrow, stop }
}`
}

/**
 * One look at the server while the headless browser is not linked (REQ-F-937). Only a server that was seen down and
 * then answered twice in a row asks for a restart: the second look leaves a page that did load the time to link.
 */
export function siteBack(state, up) {
  if (!up) return { down: true, ups: 0, restart: false }
  if (!state.down) return { down: false, ups: 0, restart: false }
  const ups = state.ups + 1
  return ups >= 2 ? { down: false, ups: 0, restart: true } : { down: true, ups, restart: false }
}
/** Whether the server answers. A gateway's 5xx is down; a sign-in proxy's redirect or 401 is up. */
export async function siteAnswers(site, get = fetch) {
  try {
    const r = await get(`${site}/api/health`, { redirect: 'manual', signal: AbortSignal.timeout(4_000) })
    r.body?.cancel().catch(() => {})
    return r.status < 500
  } catch {
    return false
  }
}
