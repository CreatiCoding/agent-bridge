// The OpenAI Codex CLI as a session runner (REQ-F-851, docs/RUNNER-DESIGN.md). Codex keeps each conversation in a
// rollout file, `$CODEX_HOME/sessions/YYYY/MM/DD/rollout-<time>-<id>.jsonl`, one JSON object a line
// ({timestamp, type, payload}). The agent reads only those files: never codex's login (auth.json) or its settings
// (config.toml). It turns them into lines of Claude Code's transcript shape in a copy of its own (the mirror), so the
// server, the page, sealing and line numbering read a codex conversation the way they read any other. The conversion
// is a pure function of the rollout: the same file always gives the same mirror, so the mirror can be made again from
// the start at any time (an agent that restarts does).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { riskyCall, bridgeSelfCall } from './guard.mjs'

// 다른 맥으로 옮기기 (REQ-F-932, moveHost): its rollout goes along. 계정·작업 폴더 옮기기 (move) are Claude Code's.
// 복제 (REQ-F-931): `codex fork`. 가벼운 복제 (lightfork) is Claude Code's alone: it asks the session for SESSION.md.
export const CODEX = Object.freeze({ id: 'codex', name: 'Codex', caps: Object.freeze(['cards', 'autoAllow', 'fork', 'moveHost']) })

/** Where codex keeps its conversations: $CODEX_HOME (as the agent was started with), else ~/.codex. */
export const codexHome = (env = process.env, home = os.homedir()) => (env.CODEX_HOME && path.isAbsolute(env.CODEX_HOME) ? env.CODEX_HOME : path.join(home, '.codex'))
export const sessionsRoot = (env, home) => path.join(codexHome(env, home), 'sessions')

/** Codex's conversation ids (UUID, v7 these days): the only thing put in a file name or on a command line. */
export const CODEX_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const ROLLOUT_RE = /^rollout-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-([0-9a-f-]{36})\.jsonl$/

/** The id in a rollout file's name, or null. */
export function rolloutId(file) {
  const m = ROLLOUT_RE.exec(path.basename(String(file)))
  return m && CODEX_ID_RE.test(m[1]) ? m[1] : null
}

// ---------- the command ----------

/** Model names codex takes (`-m`): letters, digits and . _ - only. */
export const CODEX_MODEL_RE = /^[\w.-]{1,60}$/
/** A model a codex session may be set to from the page (REQ-F-930): codex's name shape, never a Claude one. */
export const codexModelOk = (v) => typeof v === 'string' && CODEX_MODEL_RE.test(v) && !/^claude/i.test(v)
/**
 * The model codex starts with (REQ-F-930): the one picked in 세션 설정 when there is a pick ('' = codex's default,
 * undefined), else the one it ran with. Only a name codex takes and not a Claude one.
 */
export const codexRunModel = (picked, current) => {
  const m = typeof picked === 'string' ? picked : current
  return codexModelOk(m) ? m : undefined
}
/** The most models the Mac lists for the page. */
export const CODEX_MODELS_MAX = 30

/**
 * The models codex offers in its own /model picker (REQ-F-930): `$CODEX_HOME/models_cache.json`, which codex keeps
 * from its model catalog, the entries with `visibility: "list"`, as `{id: slug, name: display_name}`. Read only
 * that file (never auth.json); [] when it is missing or not codex's shape. The order is codex's.
 */
export function codexModels(env = process.env, home = os.homedir()) {
  let j
  try {
    j = JSON.parse(fs.readFileSync(path.join(codexHome(env, home), 'models_cache.json'), 'utf8'))
  } catch {
    return []
  }
  const out = []
  for (const m of Array.isArray(j?.models) ? j.models : []) {
    if (out.length >= CODEX_MODELS_MAX) break
    if (m?.visibility !== 'list' || !codexModelOk(m.slug) || out.some((x) => x.id === m.slug)) continue
    const name = typeof m.display_name === 'string' && m.display_name.trim() ? m.display_name.trim().slice(0, 60) : m.slug
    out.push({ id: m.slug, name })
  }
  return out
}

/**
 * The sandbox and approval mode a codex session starts with (REQ-F-854), as one string `<sandbox>:<approval>[:net]`.
 * Either part may be empty: codex's own default (config.toml) for it, as before 1.414. '' is both defaults.
 * danger-full-access and --dangerously-bypass-… are never taken. `:net` (network in the sandbox) only with workspace-write.
 */
export const CODEX_SANDBOXES = Object.freeze(['read-only', 'workspace-write'])
// codex-cli 0.166 lists only these two for -a (`untrusted` is not one of its values any more).
export const CODEX_APPROVALS = Object.freeze(['on-request', 'never'])

/** The mode string read: { sandbox, approval, network }, or null when it is not one. */
export function parseCodexMode(v) {
  if (v == null || v === '') return { sandbox: '', approval: '', network: false }
  if (typeof v !== 'string') return null
  const m = /^([a-z-]*):([a-z-]*)(:net)?$/.exec(v)
  if (!m) return null
  const [, sandbox, approval, net] = m
  if (sandbox && !CODEX_SANDBOXES.includes(sandbox)) return null
  if (approval && !CODEX_APPROVALS.includes(approval)) return null
  if (net && sandbox !== 'workspace-write') return null
  return { sandbox, approval, network: !!net }
}

/**
 * How hard codex thinks (REQ-F-889): `-c model_reasoning_effort="<effort>"`. Codex passes any string on to the model
 * unchecked, so only these are taken; '' is codex's own default (config.toml).
 */
export const CODEX_EFFORTS = Object.freeze(['low', 'medium', 'high', 'xhigh'])
export const codexEffortOk = (v) => typeof v === 'string' && CODEX_EFFORTS.includes(v)

/** The mode as it is kept: '' for both defaults. */
export const codexModeStr = (m) => (!m || (!m.sandbox && !m.approval) ? '' : `${m.sandbox}:${m.approval}${m.network && m.sandbox === 'workspace-write' ? ':net' : ''}`)

/**
 * The arguments codex starts with. `resume`: the conversation id to go on with (`codex resume <id>`). The folder is the
 * terminal's (tmux -c), not an argument. Nothing here comes from the server unchecked: the id and the model are
 * checked by shape, the prompt is one argument, and the sandbox and approval are only the ones parseCodexMode takes
 * (never danger-full-access or the bypass flag).
 * @param {{ resume?: string|null, fork?: string|null, model?: string, effort?: string, prompt?: string, instructions?: string, mode?: string }} o
 */
export function codexArgs({ resume = null, fork = null, model, effort, prompt, instructions, cwd, mode } = {}) {
  const out = []
  if (resume) {
    if (!CODEX_ID_RE.test(resume)) throw new Error('codex 대화 id 가 올바르지 않아요')
    out.push('resume', resume)
  } else if (fork) {
    // 복제 (REQ-F-931): a new conversation that starts from that one; codex writes a rollout of its own for it.
    if (!CODEX_ID_RE.test(fork)) throw new Error('codex 대화 id 가 올바르지 않아요')
    out.push('fork', fork)
  }
  // Its own process, not a client of codex's background daemon: closing the session's terminal ends its work, as with
  // claude (with the daemon a turn went on after the terminal was gone). No update check at start.
  out.push('--no-daemon', '-c', 'check_for_update_on_startup=false')
  // The folder the session was asked for is trusted for this run only (config.toml is not written), as claude's folder
  // trust is answered for a bridge session: its question comes seconds after the input box, and what is typed then is lost.
  if (cwd) out.push('-c', `projects.${JSON.stringify(String(cwd))}.trust_level="trusted"`)
  if (model && CODEX_MODEL_RE.test(model)) out.push('-m', model)
  // The effort asked for (REQ-F-889), on a resume too: one codex does not know is left out (codex's default).
  if (codexEffortOk(effort)) out.push('-c', `model_reasoning_effort="${effort}"`)
  // The sandbox and approval asked for (REQ-F-854); none is codex's default. A resume takes them too, so a conversation
  // another tool wrote as workspace-write opens in the mode chosen here, not codex's default.
  if (mode) {
    const m = parseCodexMode(mode)
    if (!m) throw new Error('codex 샌드박스·승인 모드가 올바르지 않아요')
    if (m.sandbox) out.push('-s', m.sandbox)
    if (m.approval) out.push('-a', m.approval)
    if (m.network) out.push('-c', 'sandbox_workspace_write.network_access=true')
  }
  // The bridge's instructions to the model, as developer instructions for this run only (config.toml is not touched).
  if (instructions) out.push('-c', `developer_instructions=${JSON.stringify(String(instructions))}`)
  if (prompt) out.push(String(prompt))
  return out
}

// ---------- finding the rollout ----------

/** The rollout files of the last `days` days, newest folder first. */
function recentFiles(root, days = 2, now = Date.now()) {
  const out = []
  const seen = new Set()
  for (let d = 0; d <= days; d++) {
    const t = new Date(now - d * 86_400_000)
    // Codex names the day folder by local time.
    const dir = path.join(root, String(t.getFullYear()), String(t.getMonth() + 1).padStart(2, '0'), String(t.getDate()).padStart(2, '0'))
    if (seen.has(dir)) continue
    seen.add(dir)
    let names = []
    try {
      names = fs.readdirSync(dir)
    } catch {}
    for (const n of names) if (ROLLOUT_RE.test(n)) out.push(path.join(dir, n))
  }
  return out
}

/** A rollout's first line, if it is its session_meta: { id, cwd, at }. */
export function rolloutMeta(file) {
  let fd
  try {
    fd = fs.openSync(file, 'r')
    // session_meta carries codex's base instructions: it can be well past 64 KB.
    const buf = Buffer.alloc(512 * 1024)
    const n = fs.readSync(fd, buf, 0, buf.length, 0)
    const end = buf.subarray(0, n).indexOf(0x0a)
    const o = JSON.parse(buf.subarray(0, end < 0 ? n : end).toString('utf8'))
    if (o?.type !== 'session_meta') return null
    const p = o.payload ?? {}
    return { id: String(p.id ?? p.session_id ?? ''), cwd: String(p.cwd ?? ''), at: Date.parse(p.timestamp ?? o.timestamp) || 0, originator: String(p.originator ?? ''), threadSource: String(p.thread_source ?? 'user'), forked: !!(p.forked_from_id || p.history_base), forkedFrom: String(p.forked_from_id ?? '') }
  } catch {
    return null
  } finally {
    if (fd !== undefined) fs.closeSync(fd)
  }
}

/**
 * The rollout a codex that this agent just started is writing: one made in the session's folder after it started,
 * that no other session has. Codex picks its own id (it takes none from outside), so the file is found, not named.
 * A copy (복제, REQ-F-931) started with `codex fork <forkOf>` writes a rollout that says it was forked from forkOf:
 * only that one is taken for it, and no fork for any other session.
 * @param {{ root: string, cwd: string, since: number, taken: Set<string>, forkOf?: string|null }} o
 */
export function findNewRollout({ root, cwd, since, taken, forkOf = null }) {
  let best = null
  for (const f of recentFiles(root, 1)) {
    const id = rolloutId(f)
    if (!id || taken.has(id)) continue
    let st
    try {
      st = fs.statSync(f)
    } catch {
      continue
    }
    if (st.birthtimeMs < since - 2000 && st.mtimeMs < since) continue
    const m = rolloutMeta(f)
    // The terminal codex's own thread: not one it starts for itself (a title) or a fork.
    if (!m || m.id !== id || m.cwd !== cwd || m.at < since - 2000 || m.originator !== 'codex-tui' || m.threadSource !== 'user' || (forkOf ? m.forkedFrom !== forkOf : m.forked)) continue
    if (!best || m.at < best.at) best = { file: f, id, at: m.at }
  }
  return best
}

/** The rollout of a conversation id on this Mac, or null. */
export function findRollout(root, id) {
  if (!CODEX_ID_RE.test(String(id))) return null
  const want = `-${id}.jsonl`
  let years = []
  try {
    years = fs.readdirSync(root).filter((y) => /^\d{4}$/.test(y)).sort().reverse()
  } catch {
    return null
  }
  for (const y of years) {
    for (const m of safeList(path.join(root, y)).filter((x) => /^\d{2}$/.test(x)).sort().reverse()) {
      for (const d of safeList(path.join(root, y, m)).filter((x) => /^\d{2}$/.test(x)).sort().reverse()) {
        const hit = safeList(path.join(root, y, m, d)).find((n) => n.endsWith(want) && ROLLOUT_RE.test(n))
        if (hit) return path.join(root, y, m, d, hit)
      }
    }
  }
  return null
}
/** How many conversations a moved one may stand on (it was copied from one that was copied …): REQ-F-932. */
export const CODEX_MOVE_CHAIN = 8
/** The most a moved codex conversation may weigh, its originals included. */
export const CODEX_MOVE_MAX = 64 * 1024 * 1024
/** The day folder codex files a rollout under, from its name: rollout-2026-12-01T22-40-55-<id>.jsonl → 2026/12/01. */
const rolloutDay = (name) => /^rollout-(\d{4})-(\d{2})-(\d{2})T/.exec(name)?.slice(1) ?? null

/**
 * A codex conversation for its move to another Mac (REQ-F-932): its rollout and those it was copied from (codex fork
 * writes only what came after, and names the one before in forked_from_id), up to CODEX_MOVE_CHAIN, as one JSON
 * text `{codexRollouts:[{name, text}]}` (the session's own first). Throws when a file is missing or it is too big.
 */
export function codexBundle(root, id) {
  const out = []
  let bytes = 0
  for (let at = id; at && out.length < CODEX_MOVE_CHAIN; ) {
    const file = findRollout(root, at)
    if (!file) throw new Error(out.length ? `이 대화가 복제해 온 codex 대화(${at.slice(0, 8)})가 이 맥에 없어요` : '이 맥에 그 codex 대화 기록이 없어요')
    const text = fs.readFileSync(file, 'utf8')
    bytes += Buffer.byteLength(text)
    if (bytes > CODEX_MOVE_MAX) throw new Error(`codex 대화가 너무 커서 옮기지 않았어요 (${Math.round(CODEX_MOVE_MAX / 1048576)}MB 넘음)`)
    out.push({ name: path.basename(file), text })
    const from = rolloutMeta(file)?.forkedFrom
    at = from && CODEX_ID_RE.test(from) && !out.some((x) => x.name.endsWith(`-${from}.jsonl`)) ? from : null
  }
  return JSON.stringify({ codexRollouts: out })
}

/**
 * A moved codex conversation put where this Mac's codex keeps its own (REQ-F-932): each rollout under its day folder.
 * A file this Mac already has is kept when it already holds everything sent (it went on here), replaced when what is
 * sent goes on from it, and refused otherwise (two Macs wrote the same conversation apart). Returns the session's id.
 */
export function importCodexBundle(root, text) {
  let j
  try {
    j = JSON.parse(text)
  } catch {
    throw new Error('옮겨 온 codex 대화를 읽지 못했어요')
  }
  const list = Array.isArray(j?.codexRollouts) ? j.codexRollouts : null
  if (!list?.length || list.length > CODEX_MOVE_CHAIN) throw new Error('옮겨 온 codex 대화를 읽지 못했어요')
  const ids = []
  for (const r of list) {
    const name = typeof r?.name === 'string' ? r.name : ''
    const id = rolloutId(name)
    const day = rolloutDay(name)
    if (!id || !day || !ROLLOUT_RE.test(name) || typeof r.text !== 'string') throw new Error('옮겨 온 codex 대화 이름이 올바르지 않아요')
    ids.push(id)
    const have = findRollout(root, id)
    if (have) {
      const old = fs.readFileSync(have, 'utf8')
      if (old.startsWith(r.text)) continue
      if (!r.text.startsWith(old)) throw new Error('받는 맥에 이 codex 대화가 따로 이어진 기록이 있어 덮어쓰지 않았어요')
      fs.writeFileSync(have, r.text, { mode: 0o600 })
      continue
    }
    const dir = path.join(root, ...day)
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    fs.writeFileSync(path.join(dir, name), r.text, { mode: 0o600, flag: 'wx' })
  }
  return ids[0]
}

/**
 * Every rollout on this Mac (the 맥의 대화 가져오기 list, REQ-F-853): { id, file, mtime, size }, newest written first.
 * Only names and stat are read here; a resumed conversation keeps writing its first day's file, so every day is looked at.
 */
export function listRollouts(root) {
  const out = []
  for (const y of safeList(root).filter((x) => /^\d{4}$/.test(x)))
    for (const m of safeList(path.join(root, y)).filter((x) => /^\d{2}$/.test(x)))
      for (const d of safeList(path.join(root, y, m)).filter((x) => /^\d{2}$/.test(x)))
        for (const n of safeList(path.join(root, y, m, d))) {
          const id = rolloutId(n)
          if (!id) continue
          const file = path.join(root, y, m, d, n)
          try {
            const st = fs.statSync(file)
            if (st.isFile() && st.size > 0) out.push({ id, file, mtime: st.mtimeMs, size: st.size })
          } catch {}
        }
  return out.sort((a, b) => b.mtime - a.mtime)
}

/**
 * What the list shows of a rollout: its folder (session_meta), and the first and last thing the person said. Only the
 * start and the end of the file are read. `user`: a conversation a person had (not a thread codex started for itself).
 */
export function rolloutInfo(file, size) {
  const meta = rolloutMeta(file)
  const read = (from, len) => {
    const fd = fs.openSync(file, 'r')
    try {
      const buf = Buffer.alloc(Math.max(0, Math.min(len, size - from)))
      const n = fs.readSync(fd, buf, 0, buf.length, from)
      return buf.subarray(0, n).toString('utf8').split('\n')
    } finally {
      fs.closeSync(fd)
    }
  }
  const said = (l) => {
    let o
    try {
      o = JSON.parse(l)
    } catch {
      return ''
    }
    const p = o?.payload
    if (o?.type !== 'response_item' || p?.type !== 'message' || p.role !== 'user') return ''
    const t = textOf(p.content, 'input_text')
    return !t.trim() || hiddenUserText(t) ? '' : t.replace(/\s+/g, ' ').trim().slice(0, 160)
  }
  let head = []
  let tail = []
  try {
    head = read(0, 512 * 1024)
    tail = size > 512 * 1024 ? read(size - 65536, 65536).slice(1) : []
  } catch {}
  const all = [...head, ...tail]
  return {
    id: meta?.id ?? '',
    cwd: meta?.cwd ?? '',
    user: !!meta && meta.threadSource === 'user',
    first: head.map(said).find(Boolean) ?? '',
    last: [...all].reverse().map(said).find(Boolean) ?? '',
  }
}

const safeList = (dir) => {
  try {
    return fs.readdirSync(dir)
  } catch {
    return []
  }
}

// ---------- rollout → Claude Code's transcript lines ----------

/** What codex puts in the conversation for the model, not said by anyone: never shown. */
const WRAPPED_RE = /^\s*<([a-z][a-z0-9_-]*)(?:\s[^>]*)?>[\s\S]*<\/\1>\s*$/
const HIDDEN_HEAD_RE = /^\s*(# AGENTS\.md instructions|<environment_context>|<user_instructions>|<turn_aborted>|<skills_instructions>|<permissions instructions>)/
export const hiddenUserText = (t) => WRAPPED_RE.test(t) || HIDDEN_HEAD_RE.test(t)

/** A stable id for a mirror line: the same rollout line always gets the same one. */
const lineId = (sid, off, i) => {
  const h = crypto.createHash('sha256').update(`${sid}:${off}:${i}`).digest('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`
}

const textOf = (content, kind) =>
  (Array.isArray(content) ? content : [])
    .filter((c) => c && c.type === kind && typeof c.text === 'string')
    .map((c) => c.text)
    .join('\n')

/** A thinking's summary parts, one paragraph each, up to REASONING_MAX characters; '' when it has none. */
export const REASONING_MAX = 4000
export function reasoningText(summary) {
  const t = textOf(summary, 'summary_text')
    .split('\n')
    .map((l) => l.trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return t.length > REASONING_MAX ? `${t.slice(0, REASONING_MAX - 1)}…` : t
}

const parseArgs = (s) => {
  if (s && typeof s === 'object') return s
  try {
    const v = JSON.parse(String(s ?? ''))
    return v && typeof v === 'object' && !Array.isArray(v) ? v : { input: String(s ?? '') }
  } catch {
    return { input: String(s ?? '') }
  }
}

/** The files an apply_patch touches, from its `*** … File: path` lines. */
export function patchFiles(patch) {
  return [...String(patch ?? '').matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm)].map((m) => m[1].trim())
}

/** A codex tool call as Claude Code's tool_use: the page already knows how to draw these. */
export function toolUse(name, rawArgs, id) {
  const a = parseArgs(rawArgs)
  const shell = (cmd) => ({ type: 'tool_use', id, name: 'Bash', input: { command: Array.isArray(cmd) ? cmd.join(' ') : String(cmd ?? ''), ...(a.justification ? { description: String(a.justification) } : {}) } })
  if (['exec_command', 'shell', 'shell_command', 'container.exec', 'local_shell'].includes(name)) return shell(a.cmd ?? a.command)
  if (name === 'apply_patch') {
    const patch = typeof a.input === 'string' ? a.input : String(a.patch ?? '')
    const files = patchFiles(patch)
    return { type: 'tool_use', id, name: 'Edit', input: { file_path: files[0] ?? '', ...(files.length > 1 ? { files } : {}), patch } }
  }
  if (name === 'update_plan' && Array.isArray(a.plan)) {
    const todos = a.plan.slice(0, 100).map((p) => ({ content: String(p?.step ?? ''), status: ['pending', 'in_progress', 'completed'].includes(p?.status) ? p.status : 'pending', activeForm: String(p?.step ?? '') }))
    return { type: 'tool_use', id, name: 'TodoWrite', input: { todos } }
  }
  return { type: 'tool_use', id, name: String(name || 'tool').slice(0, 80), input: a }
}

const outputOf = (o) => {
  if (typeof o === 'string') return { text: o, error: false }
  if (o && typeof o === 'object') return { text: typeof o.content === 'string' ? o.content : JSON.stringify(o.content ?? o), error: o.success === false }
  return { text: '', error: false }
}

/**
 * A token_count event → the session's usage, the shape Claude Code's status line gives (REQ-F-855): context from the
 * last call's tokens over the model's window, the 5-hour and weekly limits from rate_limits (each told apart by its
 * window_minutes; resets_at is in seconds). A part the event leaves out (rate_limits null) keeps what `prev` had.
 */
export function codexUsage(p, prev = null) {
  const pct = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : null)
  const u = { context: null, window: null, fiveHour: null, week: null, cost: null, fiveHourResetsAt: null, weekResetsAt: null, ...(prev ?? {}) }
  const info = p?.info
  const win = Number(info?.model_context_window) || 0
  const used = Number(info?.last_token_usage?.total_tokens)
  if (win > 0) u.window = win
  if (win > 0 && Number.isFinite(used) && used >= 0) u.context = Math.min(100, Math.round((used / win) * 100))
  const rl = p?.rate_limits
  if (rl && typeof rl === 'object') {
    for (const [k, l] of [['primary', rl.primary], ['secondary', rl.secondary]]) {
      if (!l || typeof l !== 'object' || pct(l.used_percent) == null) continue
      const m = Number(l.window_minutes)
      const week = m ? m >= 24 * 60 : k === 'secondary'
      const at = Number(l.resets_at) * 1000 || null
      if (week) Object.assign(u, { week: pct(l.used_percent), weekResetsAt: at })
      else Object.assign(u, { fiveHour: pct(l.used_percent), fiveHourResetsAt: at })
    }
  }
  return u
}

/**
 * One rollout line → what it gives: Claude Code transcript lines (objects) and turn signals ('begin', 'end').
 * `st` carries what earlier lines said (the model in use) and is changed in place.
 * @param {object} o the parsed rollout line
 * @param {{ sid: string, off: number, st: { model?: string } }} c
 */
export function convertLine(o, { sid, off, st }) {
  const out = []
  const signals = []
  const at = typeof o?.timestamp === 'string' ? o.timestamp : undefined
  const p = o?.payload ?? {}
  const base = (i) => ({ uuid: lineId(sid, off, i), timestamp: at, sessionId: sid })
  const user = (content) => out.push({ type: 'user', ...base(out.length), message: { role: 'user', content } })
  const assistant = (content, model = st.model || 'codex') => out.push({ type: 'assistant', ...base(out.length), message: { role: 'assistant', model, content } })
  if (o?.type === 'turn_context' && typeof p.model === 'string') st.model = p.model.slice(0, 60)
  if (o?.type === 'event_msg') {
    if (p.type === 'task_started' || p.type === 'turn_started') signals.push('begin')
    else if (p.type === 'task_complete' || p.type === 'turn_complete') signals.push('end')
    else if (p.type === 'turn_aborted') signals.push('aborted')
    else if (p.type === 'token_count') st.usage = codexUsage(p, st.usage)
    else if (p.type === 'error' && typeof p.message === 'string') assistant([{ type: 'text', text: `⚠️ codex: ${p.message.slice(0, 2000)}` }], '<synthetic>')
  }
  if (o?.type === 'response_item') {
    if (p.type === 'message' && p.role === 'user') {
      const t = textOf(p.content, 'input_text')
      if (t.trim() && !hiddenUserText(t)) user(t)
    } else if (p.type === 'message' && p.role === 'assistant') {
      const t = textOf(p.content, 'output_text')
      if (t.trim()) assistant([{ type: 'text', text: t }])
    } else if (p.type === 'reasoning') {
      // Codex's thinking, as the summary it shows (REQ-F-851 rule 9b): written once a thinking ends. Its own block
      // type, not "thinking", so Claude Code's thinking blocks stay as they were. Raw reasoning (content) is left out.
      const t = reasoningText(p.summary)
      if (t) assistant([{ type: 'reasoning', text: t }])
    } else if ((p.type === 'function_call' || p.type === 'custom_tool_call') && p.call_id) {
      assistant([toolUse(p.name, p.type === 'custom_tool_call' ? { input: p.input } : p.arguments, String(p.call_id))])
    } else if (p.type === 'local_shell_call' && p.call_id) {
      assistant([toolUse('local_shell', { command: p.action?.command }, String(p.call_id))])
    } else if ((p.type === 'function_call_output' || p.type === 'custom_tool_call_output') && p.call_id) {
      const r = outputOf(p.output)
      user([{ type: 'tool_result', tool_use_id: String(p.call_id), content: r.text, ...(r.error ? { is_error: true } : {}) }])
    } else if (p.type === 'web_search_call') {
      // Done when it is written: its result is part of the answer that follows.
      const id = `ws-${lineId(sid, off, 9)}`
      const q = p.action?.query ?? p.action?.queries?.[0] ?? ''
      assistant([{ type: 'tool_use', id, name: 'WebSearch', input: { query: String(q) } }])
      user([{ type: 'tool_result', tool_use_id: id, content: String(q) }])
    }
  }
  return { lines: out, signals }
}

/**
 * Brings the mirror up to date with the rollout. `state` is the session's: { off } is how far the rollout has been
 * read (bytes), { st } what conversion carries. With no `off` yet (a new agent, a mirror that is gone, a rollout that
 * shrank) the mirror is made again from the start, into a temporary file renamed over it. Only whole lines are read.
 * Returns the turn signals of the lines read now, and whether the mirror was made again (whose signals tell only
 * whether a turn is open at its end).
 * @param {{ rollout: string, mirror: string, sid: string, state: { off?: number, st?: object } }} o
 */
export function syncMirror({ rollout, mirror, sid, state }) {
  let size
  try {
    size = fs.statSync(rollout).size
  } catch {
    return { signals: [], rebuilt: false, missing: true }
  }
  const rebuild = state.off == null || size < state.off || !fs.existsSync(mirror)
  if (rebuild) Object.assign(state, { off: 0, st: {} })
  if (size === state.off) return { signals: [], rebuilt: false }
  const fd = fs.openSync(rollout, 'r')
  const signals = []
  const parts = []
  // The answers codex finished in what was read (REQ-F-851 규칙 9d): the preview of one must not come back.
  const answers = []
  try {
    let pos = state.off
    while (pos < size) {
      const buf = Buffer.alloc(Math.min(size - pos, 8 * 1024 * 1024))
      const n = fs.readSync(fd, buf, 0, buf.length, pos)
      const end = buf.subarray(0, n).lastIndexOf(0x0a)
      if (end < 0) break
      let at = 0
      for (const raw of buf.subarray(0, end).toString('utf8').split('\n')) {
        const off = pos + at
        at += Buffer.byteLength(raw) + 1
        if (!raw.trim()) continue
        let o
        try {
          o = JSON.parse(raw)
        } catch {
          continue
        }
        const r = convertLine(o, { sid, off, st: (state.st ??= {}) })
        for (const l of r.lines) {
          parts.push(JSON.stringify(l))
          if (l.type === 'assistant') for (const b of l.message?.content ?? []) if (b?.type === 'text' && b.text) answers.push(b.text)
        }
        signals.push(...r.signals)
      }
      pos += end + 1
      if (end + 1 < n && n === buf.length) continue
      if (end + 1 < n) break
    }
    state.off = pos
  } finally {
    fs.closeSync(fd)
  }
  const text = parts.length ? `${parts.join('\n')}\n` : ''
  if (rebuild) {
    fs.mkdirSync(path.dirname(mirror), { recursive: true, mode: 0o700 })
    const tmp = `${mirror}.${process.pid}.tmp`
    fs.writeFileSync(tmp, text, { mode: 0o600 })
    fs.renameSync(tmp, mirror)
    return { signals: turnOpenAt(signals) ? ['begin'] : [], rebuilt: true, answers }
  }
  if (text) fs.appendFileSync(mirror, text, { mode: 0o600 })
  return { signals, rebuilt: false, answers }
}

/** Letters and digits only: a screen's rendering and the markdown it came from compare the same. */
const squashText = (s) => String(s ?? '').replace(/[^\p{L}\p{N}]+/gu, '')
/**
 * Whether a preview read off the screen is an answer codex already finished (REQ-F-851 규칙 9d, 1.572): the start of
 * one (60 letters and digits, or all of the shorter) is the start of the other. The screen shows a finished answer
 * until codex draws what comes next, and the page already has it from the rollout.
 */
export function previewIsAnswer(preview, answer) {
  const a = squashText(preview)
  const b = squashText(answer)
  if (!a || !b) return false
  const n = Math.min(60, a.length, b.length)
  return a.slice(0, n) === b.slice(0, n)
}

/** Whether the last turn signal leaves a turn open. */
export const turnOpenAt = (signals) => {
  for (let i = signals.length - 1; i >= 0; i--) if (signals[i] !== 'begin') return false
  else return true
  return false
}

// ---------- the screen ----------

/** Codex says it is working on the line above its input box: "• Working (12s • esc to interrupt)". */
export const CODEX_WORKING_RE = /\((?:\d+[hms]\s*)+[^)]*esc to interrupt\)|^\s*[•◦]\s+\S.*\(\d+s\b/m
/**
 * What codex says it is doing on its working line, "• Exploring the repo (2m 03s • esc to interrupt)": the header of
 * the reasoning summary it streams, which goes into the rollout only once that thinking is over. Null for the bare
 * "Working" (nothing more than the spinner already says) or when no working line is on screen.
 */
export function codexStatus(screen) {
  const lines = String(screen ?? '').split('\n')
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = /^\s*(?:[•◦●○·]\s+)?(\S.*?)\s+\((?:\d+[hms]\s*)+[^)]*esc to interrupt\)/.exec(lines[i])
    if (!m) continue
    const h = m[1].replace(/\*\*/g, '').trim()
    return !h || /^working$/i.test(h) ? null : h.slice(0, 120)
  }
  return null
}
/**
 * What codex has written above its input box: the screen up to the last "›" line, blank lines and trailing spaces
 * dropped. Codex hides its working line while it streams an answer, so this text growing is the only sign it is
 * still working; the rollout gets the answer only once it is whole (REQ-F-851 규칙 9c).
 */
export function codexScreenBody(screen) {
  const lines = String(screen ?? '').split('\n')
  const box = lines.findLastIndex((l) => /^\s*›/.test(l))
  return (box < 0 ? lines : lines.slice(0, box))
    .map((l) => l.trimEnd())
    .filter(Boolean)
    .join('\n')
}

/** What the status line says while codex writes its answer with no working line on screen (REQ-F-851 규칙 9c). */
export const CODEX_WRITING = '답 쓰는 중'
/** How long after the text above the box last grew codex still counts as writing (a look comes every 1.5 s or more). */
export const CODEX_WRITING_MS = 10_000

/** Codex's own items on screen that are not an answer: a command, a search, an edit, a plan, a wait. */
const CODEX_ITEM_RE = /^[•◦]\s+(?:Ran|Running|Explored|Exploring|Edited|Editing|Added|Deleted|Updated Plan|Searched|Searching|Waited|Waiting|Called|Calling|Read|Reading|Listed|Applied|Proposed|Interrupted|Context compacted|Messages to be submitted|Working)\b/
/** The longest answer the preview carries; the whole answer still comes from the rollout. */
export const CODEX_PREVIEW_MAX = 20_000

/**
 * The answer codex is writing right now, read off its screen (REQ-F-851 규칙 9d): the last "• " item above the input
 * box, its "• " and the two spaces codex indents the lines under it dropped. The rollout gets the answer only once it
 * is whole, and a long one takes a minute: this is what the page shows meanwhile, as Claude Code's (REQ-F-036).
 * '' when a working line is on screen (codex is not writing), when the last item is a command or a search, when the
 * person's message is the last thing on screen, or when the answer's first line is off the top.
 */
export function codexWritingPreview(screen, width = 0) {
  const lines = String(screen ?? '').split('\n').map((l) => l.trimEnd())
  if (CODEX_WORKING_RE.test(lines.join('\n'))) return ''
  const box = lines.findLastIndex((l) => /^›/.test(l))
  if (box < 0) return ''
  let start = -1
  for (let i = box - 1; i >= 0; i--) {
    if (/^[•◦]\s/.test(lines[i])) {
      start = i
      break
    }
    if (/^\S/.test(lines[i])) return '' // the person's message, or a line codex drew at column 0: no answer under it
  }
  if (start < 0 || CODEX_ITEM_RE.test(lines[start])) return ''
  const shown = lines.slice(start, box)
  while (shown.length && !shown.at(-1).trim()) shown.pop()
  const text = unwrapCodex(shown, width)
  return text.length > CODEX_PREVIEW_MAX ? `${text.slice(0, CODEX_PREVIEW_MAX - 1)}…` : text
}

const HANGUL_CJK_RE = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿＀-｠]/u
/** Terminal columns a string takes: CJK and Hangul are two (as preview.mjs visualWidth). */
const cols = (s) => [...s].reduce((w, ch) => w + (HANGUL_CJK_RE.test(ch) ? 2 : 1), 0)

/**
 * The item's lines as text: its "• " and codex's two-space indent dropped, and the breaks that were only codex
 * wrapping a paragraph at the terminal's `width` put back. As Claude Code's (preview.mjs canJoin): a line was wrapped
 * when the next line's first word would not have fit after it, and the next is not a list item, a heading, a fence,
 * or indented further (a table, code). Codex breaks Korean at a space or inside a word, and the screen cannot tell
 * which (both fill the line to its last column or one short), so the lines join with a space, as markdown would show
 * them anyway. Width 0: no joining.
 */
function unwrapCodex(shown, width) {
  const out = []
  let above = null
  shown.forEach((l, i) => {
    const text = i === 0 ? l.replace(/^[•◦]\s+/, '') : l.replace(/^ {1,2}/, '')
    const block = !text.trim() || /^(\s|[-*+]\s|\d+[.)]\s|#{1,6}\s|```|\|)/.test(text)
    if (width > 0 && above && !block && cols(above) + 1 + cols(text.split(' ')[0]) > width) out[out.length - 1] += ` ${text}`
    else out.push(text)
    above = text.trim() && !/^(#{1,6}\s|```)/.test(text) ? l : null
  })
  return out.join('\n')
}

/** The input box, empty: "› Ask Codex to do anything" (the placeholder) or a bare "›" as the last prompt line. */
const EMPTY_BOX_RE = /^\s*›\s*(Ask Codex to do anything|Implement \{feature\}|Find and fix a bug in @filename|Explain this codebase|Summarize recent commits|Write tests for @filename|Improve documentation in @filename|Run \/review on my current changes|Use \/skills to list available skills)?\s*$/m

/** 'idle' when codex waits with nothing typed and nothing running; null otherwise. */
export function codexIdle(screen) {
  return EMPTY_BOX_RE.test(screen) && !CODEX_WORKING_RE.test(screen) && !codexQuestion(screen) && !trustDialog(screen) ? 'idle' : null
}

/** The folder trust question codex asks the first time it runs in a folder. */
export const trustDialog = (screen) => /Trust this folder\?/.test(screen) && /^\s*›?\s*1\.\s+Trust and continue/m.test(screen)

/** Whether `head` (the start of what was typed) is still in the input box: the last "›" line and the lines under it. */
export function codexBoxHas(screen, head) {
  if (!head) return false
  const lines = screen.split('\n')
  const i = lines.findLastIndex((l) => /^\s*›\s/.test(l))
  if (i < 0) return false
  return lines.slice(i, i + 6).join('\n').includes(head) && !CODEX_WORKING_RE.test(lines.slice(i).join('\n'))
}

// ---------- slash commands ----------
// Codex draws what a slash command shows (/status, /mcp, …) only on its screen: nothing of it goes into the rollout,
// so the page would see no answer. Some commands open a full-screen pager (/diff: "q close") or a picker (/model:
// "enter select · esc back") that stays open and takes whatever is typed next. The agent reads these off the screen.

/** A note holds 2,000 characters (the server cuts there): what a command showed is cut first, so the note stays whole. */
const SLASH_MAX = 1600
const tidy = (lines) => {
  const out = []
  for (const l of lines.map((x) => x.replace(/\s+$/, ''))) if (l || (out.length && out[out.length - 1])) out.push(l)
  while (out.length && !out[out.length - 1]) out.pop()
  const text = out.join('\n')
  return text.length > SLASH_MAX ? `${text.slice(0, SLASH_MAX)}\n…` : text
}
/** The last few lines with something on them: where codex puts a view's key hints. */
const footer = (lines, n = 4) => lines.filter((l) => l.trim()).slice(-n)

/** How many times `cmd` stands alone on a line, as codex echoes a slash command into its history. */
export const slashEchoes = (screen, cmd) => screen.split('\n').filter((l) => l.trimEnd() === String(cmd).trim()).length

/**
 * What a slash command printed into codex's history: the lines under its last echo, down to the input box (the last
 * "›" line). Null while the echo or the box below it is not on screen.
 */
export function slashOutput(screen, cmd) {
  const lines = screen.split('\n')
  const box = lines.findLastIndex((l) => /^\s*›(\s|$)/.test(l))
  if (box < 0) return null
  const echo = lines.slice(0, box).findLastIndex((l) => l.trimEnd() === String(cmd).trim())
  if (echo < 0) return null
  return tidy(lines.slice(echo + 1, box))
}

/** Codex's full-screen pager (/diff and the like): the page on screen without its title and key hints, and whether there is more. */
export function codexPager(screen) {
  const lines = screen.split('\n')
  const foot = footer(lines)
  if (!foot.some((l) => /^\s*q close\s*$/.test(l)) || !foot.some((l) => /to scroll/.test(l))) return null
  const rule = lines.findLastIndex((l) => /^─{8,}.*%/.test(l.trim()))
  const body = lines.slice(0, rule < 0 ? lines.length : rule).filter((l) => !/^~\s*$/.test(l))
  if (body.length && /^\/(?: \S)+ \//.test(body[0])) body.shift()
  const pct = rule < 0 ? null : /(\d+)%/.exec(lines[rule])?.[1]
  return { text: tidy(body), more: pct != null && Number(pct) < 100 }
}

/** A picker codex opened in place of the input box (/model, /permissions …): its lines up to a wide gap. */
export function codexPicker(screen) {
  if (codexQuestion(screen) || trustDialog(screen)) return null
  const lines = screen.split('\n')
  const foot = footer(lines, 2)
  if (!foot.some((l) => /\benter (?:to )?select\b/i.test(l) || /\besc (?:to )?(?:go )?back\b/i.test(l))) return null
  const at = lines.findLastIndex((l) => l === foot[foot.length - 1])
  const body = []
  let blanks = 0
  for (let i = at - 1; i >= 0 && body.length < 30; i--) {
    if (!lines[i].trim()) {
      if (++blanks >= 3) break
    } else blanks = 0
    body.unshift(lines[i])
  }
  return { text: tidy(body.filter((l) => !/^\s*[↑↓]\s*$/.test(l))) }
}

/**
 * Codex's approval question ("Would you like to run the following command?", "… make the following edits?", …) with
 * its options. Each option ends with the key that picks it — "(y)", "(p)", "(esc)" — and that key, not a number, is
 * what answering presses. Null when no such question is on screen.
 */
export function parseApproval(screen) {
  const lines = screen.split('\n')
  const foot = lines.findLastIndex((l) => /Press enter to confirm or esc to cancel/i.test(l))
  if (foot < 0) return null
  // The options are the block of lines right above the footer. A long option ("Yes, and don't ask again for commands
  // that start with `…`") wraps, so its key "(p)" sits on a line without a number: an option runs from its number to
  // the line its key ends, however many lines that is. Lines above the first number (an option cut by the screen's
  // top) are left out rather than guessed.
  let end = foot - 1
  while (end >= 0 && !lines[end].trim()) end--
  let start = end
  while (start > 0 && start > end - APPROVAL_OPTION_LINES && lines[start - 1].trim()) start--
  const groups = []
  for (let i = start; i <= end; i++) {
    const m = /^\s*(›\s*)?(\d+)\.\s+(.*)$/.exec(lines[i])
    if (m) groups.push({ at: i, n: Number(m[2]), text: m[3].trim(), selected: !!m[1] })
    else if (groups.length) groups[groups.length - 1].text += ` ${lines[i].trim()}`
  }
  const opts = []
  let first = -1
  for (let g = groups.length - 1; g >= 0; g--) {
    const m = /^(.*?)\s*\(([a-z]|esc)\)$/i.exec(groups[g].text)
    if (!m) break
    const { at, n, selected } = groups[g]
    opts.unshift({ n, label: m[1], key: m[2].toLowerCase() === 'esc' ? 'Escape' : m[2].toLowerCase(), selected })
    first = at
  }
  if (!opts.length) return null
  // The question sits above the command, which can run to any length (a heredoc script): look up to the last thing
  // the person typed into the history ("› …"), not a fixed number of lines.
  let q = -1
  let typed = -1
  for (let i = first - 1; i >= 0; i--) {
    if (/^\s*(Would you like|Do you want|Allow)\b.*\?\s*$/.test(lines[i])) {
      q = i
      break
    }
    if (/^\s*›\s/.test(lines[i])) {
      typed = i
      break
    }
  }
  // A command too long for the screen pushes the question off its top: the footer and the keyed options are enough
  // to know codex waits for an answer, so the card says so and shows what is still on screen.
  const top = q >= 0 ? q : Math.max(typed, first - APPROVAL_CONTEXT_LINES - 1, -1)
  const question = q >= 0 ? lines[q].trim() : APPROVAL_UNKNOWN
  const context = lines
    .slice(top + 1, first)
    .map((l) => l.trim())
    .filter(Boolean)
    .join('\n')
  return { question, context, options: opts }
}

/**
 * Codex's MCP elicitation form, its own window apart from the command approval (REQ-F-859): an MCP tool call waiting
 * for `mcp_tool_call_approval` ("Allow the x MCP server to run tool "y"?" with "1. Allow  Run the tool and continue",
 * "… Cancel  Cancel this tool call"), or a server's own question. It has no "(y)" keys: a digit picks an option and
 * sends it, esc cancels. Its footer is "enter to submit | esc to cancel" and a "Field 1/1" line heads it. An option is
 * its label and, after a wide gap, what it does. A field to type into (no options) is still a question waiting: its only
 * option is to cancel. Null when no such form is on screen.
 */
export function parseMcpApproval(screen) {
  const lines = screen.split('\n')
  const foot = lines.findLastIndex((l) => /\benter to submit \| esc to cancel\s*$/i.test(l))
  if (foot < 0) return null
  const head = lines.slice(0, foot).findLastIndex((l) => /^\s*Field \d+\/\d+\b/.test(l))
  if (head < 0) return null
  const groups = []
  for (let i = head + 1; i < foot; i++) {
    const m = /^\s*(›\s*)?(\d+)\.\s+(.*)$/.exec(lines[i])
    if (m) groups.push({ at: i, n: Number(m[2]), text: m[3].trim(), selected: !!m[1] })
    // A description too long for its line goes on under it; a blank line ends the list.
    else if (groups.length && !lines[i].trim()) break
    else if (groups.length) groups[groups.length - 1].text += ` ${lines[i].trim()}`
  }
  const first = groups.length ? groups[0].at : foot
  // The box a typed field shows ("› Type your answer") is not part of the question.
  const body = lines
    .slice(head + 1, first)
    .map((l) => l.trim())
    .filter((l) => l && !/^›/.test(l))
  const question = body.shift() ?? MCP_APPROVAL_UNKNOWN
  const options = groups.map(({ n, text, selected }) => {
    const [label, ...rest] = text.split(/\s{2,}/)
    return { n, label: label.trim(), description: rest.join(' ').trim(), key: String(n), selected }
  })
  // Digits pick only options 1-9; esc cancels any form, a typed one too.
  if (options.some((o) => o.n < 1 || o.n > 9)) return null
  if (!options.some((o) => /^cancel\b/i.test(o.label))) options.push({ n: options.length + 1, label: 'Cancel', description: '이 요청을 취소', key: 'Escape', selected: false })
  return { kind: 'mcp', question, context: body.join('\n'), options }
}

/** The card's title when an MCP form's question is not on screen. */
export const MCP_APPROVAL_UNKNOWN = 'Codex 가 MCP 승인을 기다려요'

/** Either window codex asks in: a command or edit approval, or an MCP elicitation (REQ-F-859). */
export const codexQuestion = (screen) => parseApproval(screen) ?? parseMcpApproval(screen)

/** The card's kind of an option of codex's question, by its label. */
export function codexOptionKind(label) {
  if (/^(no|deny|cancel|false|decline)\b/i.test(label)) return 'deny'
  if (/don'?t ask again|always/i.test(label)) return 'allow-always'
  if (/session/i.test(label)) return 'allow-session'
  return 'allow-once'
}

/** The card's title when codex's question line is not on screen (a command longer than the terminal). */
export const APPROVAL_UNKNOWN = 'Codex 가 터미널에서 승인을 기다려요'
/** How many lines above the options the card shows as context when the question line is not on screen. */
const APPROVAL_CONTEXT_LINES = 30
/** How many lines above the footer the options (wrapped ones included) may take. */
const APPROVAL_OPTION_LINES = 40

/**
 * What 전부 허용 answers a codex approval with (REQ-F-856): the option that allows this once ("Yes, proceed"), never
 * one that allows from then on ("don't ask again") nor a refusal; null when there is none. `tools` are the calls the
 * risk check (guard.mjs riskyCall) reads: a command is the one after "$ " with its lines; an edit is every file it names
 * as an Edit (so a shell start file or a secret is judged as the file it is, 1.420) plus the whole text as a command.
 * `unknown` says why the kind or the targets could not be read for sure: 안전한 전부 허용 then asks (1.420).
 */
export function codexAutoAnswer(a) {
  if (!a) return null
  if (a.kind === 'mcp') return codexMcpAutoAnswer(a)
  const yes = a.options.find((o) => o.key !== 'Escape' && /^yes\b/i.test(o.label) && !/don'?t ask|always|session/i.test(o.label))
  if (!yes) return null
  const lines = a.context.split('\n')
  const at = lines.findIndex((l) => l.startsWith('$ '))
  const whole = { name: 'Bash', input: { command: `${a.question}\n${a.context}` } }
  if (at >= 0) {
    const tool = { name: 'Bash', input: { command: lines.slice(at).join('\n').slice(2) } }
    return { option: yes, tool, tools: [tool], unknown: null }
  }
  if (/\bedits?\b|\bpatch\b/i.test(a.question)) {
    const files = codexEditFiles(a.context)
    const tools = [whole, ...files.map((f) => ({ name: 'Edit', input: { file_path: f } }))]
    return { option: yes, tool: whole, tools, unknown: files.length ? null : '대상 파일을 알 수 없는 수정' }
  }
  return { option: yes, tool: whole, tools: [whole], unknown: '종류를 알 수 없는 승인' }
}

/**
 * 전부 허용 on an MCP tool call's approval (REQ-F-859 rule 6, 1.449): judged as Claude Code's PermissionRequest is
 * for an `mcp__<server>__<tool>` call, so the person who turned 전부 허용 on is not asked for every Slack message.
 * Only codex's own tool-call approval ('Allow the x MCP server to run tool "y"?') with a plain "Allow" (once, never
 * "for this session" nor "Always allow"); a server's own question, a field to type into, or a form whose question is
 * off screen stays a card. The argument lines ("Path: ~/.ssh/id_rsa") go along as the call's input, so the risk
 * check reads a file it names as Claude's does; arguments not read for sure (wrapped, cut short) are asked (1.454).
 */
function codexMcpAutoAnswer(a) {
  const m = /^Allow the (.+?) MCP server to run tool "(.+)"\?$/.exec(String(a.question ?? '').trim())
  if (!m) return null
  const allow = a.options.find((o) => o.key !== 'Escape' && /^allow$/i.test(o.label.trim()))
  if (!allow) return null
  const { input, unsure } = codexMcpArgs(a.context)
  const tool = { name: `mcp__${m[1]}__${m[2]}`, input }
  // riskyCall reads only a "path" of an MCP call: every value, and every word of it that may be a file, also goes
  // as a Read of its own, so a secret under any key or on a wrapped line is judged as the file it is.
  const values = Object.values(input)
  const files = [...new Set([...values, ...values.flatMap((v) => codexEditFiles(v))])]
  const tools = [tool, ...files.map((f) => ({ name: 'Read', input: { file_path: f } }))]
  return { option: allow, tool, tools, unknown: unsure }
}

/**
 * The argument lines of an MCP approval ("Path: ~/.ssh/id_rsa") as the call's input. A value codex wrapped onto the
 * lines under its key, a line with no key, an empty value or one cut short ("…") is joined to the key before it but
 * makes `unsure` say why the arguments are not read for sure: 안전한 전부 허용 then asks.
 */
export function codexMcpArgs(context) {
  const input = {}
  let key = null
  let unsure = null
  for (const raw of String(context ?? '').split('\n')) {
    const l = raw.trim()
    if (!l) continue
    const kv = /^([A-Za-z][\w ]*?)\s*:\s*(.*)$/.exec(l)
    // "https://…" on a line of its own is a wrapped value, not a key "https".
    if (kv && !kv[2].startsWith('//')) {
      key = kv[1].toLowerCase().replace(/\s+/g, '_')
      if (key in input) unsure ??= '같은 이름이 두 번 나온 MCP 인자'
      input[key] = kv[2]
      if (!kv[2]) unsure ??= '여러 줄로 나뉜 MCP 인자'
    } else {
      unsure ??= '여러 줄로 나뉜 MCP 인자'
      key ??= '_'
      input[key] = input[key] ? `${input[key]}\n${l}` : l
    }
    if (/…|\.\.\.$/.test(l)) unsure ??= '잘린 MCP 인자'
  }
  for (const k of Object.keys(input)) if (!input[k]) unsure ??= '값이 보이지 않는 MCP 인자'
  return { input, unsure }
}

/**
 * Every word of an edit approval that may be a file: one with a "/", a dot file (".zshrc") or a name with an
 * extension. Words of the diff itself may come along too; they only make the check ask more, never less.
 */
export function codexEditFiles(text) {
  const out = new Set()
  for (let w of String(text ?? '').split(/[\s'"`()[\]{},;]+/)) {
    w = w.replace(/^[+\-*•└├│>]+/, '').replace(/[:.]+$/, '')
    if (!w || /^[a-z][a-z0-9+.-]*:\/\//i.test(w)) continue
    if (w.includes('/') || /^\.[\w-][\w.-]*$/.test(w) || /^[\w@+-]+(\.[\w-]+)+$/.test(w)) out.add(w)
  }
  return [...out]
}

/**
 * Why 전부 허용 must ask about this approval in the mode the session is in now, or null to answer it (REQ-F-856):
 * 전부 허용 asks only for what is the Mac terminal's own (bridgeSelfCall); 안전한 전부 허용 also for a question pushed
 * off the screen, an approval whose kind or files are not known, and a risky call. 'off' when 전부 허용 is not on.
 * Judged again right before the key, with the mode as it is then (1.420).
 */
export function codexAutoRisk(a, pick, { autoAllow, allowAll, cwd = '', home = '' }) {
  if (!autoAllow) return 'off'
  const first = (f) => pick.tools.map(f).find(Boolean) ?? null
  if (allowAll) return first(bridgeSelfCall)
  if (a.question === APPROVAL_UNKNOWN) return '화면에 다 보이지 않는 명령'
  // A risk it can name says more than "not read for sure"; either one asks.
  return first((t) => riskyCall(t, { cwd, home })) ?? pick.unknown
}

/**
 * One approval as a whole (question, context, option labels): the same string only while the very same window is on
 * screen. 전부 허용 compares it again right before it sends its key (REQ-F-856 rule 6); null for no approval.
 */
export const codexApprovalSig = (a) => (a ? `codex|${a.question}|${a.context}|${a.options.map((o) => o.label).join('|')}` : null)

// ---------- ChatGPT sign-in (REQ-F-929) ----------
// The agent never reads codex's auth.json: what it knows of the sign-in is what `codex login status` says, and a
// sign-in is codex's own device-code login (`codex login --device-auth`), whose address and code are read off its output.

const ANSI_RE = /\x1b\[[0-?]*[ -/]*[@-~]/g

/**
 * `codex login status`, said or failed: {loggedIn, method}. loggedIn null when it could not tell (no answer, a timeout,
 * words it does not know). method 'chatgpt', 'apikey' or ''.
 */
export function parseCodexLoginStatus(text) {
  const t = String(text ?? '').replace(ANSI_RE, '')
  if (/\bnot logged in\b/i.test(t)) return { loggedIn: false, method: '' }
  if (/\blogged in using chatgpt\b/i.test(t)) return { loggedIn: true, method: 'chatgpt' }
  if (/\blogged in using (?:an )?api key\b/i.test(t)) return { loggedIn: true, method: 'apikey' }
  if (/\blogged in\b/i.test(t)) return { loggedIn: true, method: '' }
  return { loggedIn: null, method: '' }
}

/** Where a device-code sign-in may send the person: OpenAI's and ChatGPT's own https pages only. */
export const CODEX_LOGIN_URL_RE = /^https:\/\/(?:[a-z0-9-]+\.)*(?:openai\.com|chatgpt\.com)(?:\/[\w\-./?=&%#~]*)?$/i
/** The one-time code as codex prints it (e.g. `ABCD-EFGH`). */
export const CODEX_LOGIN_CODE_RE = /^[A-Z0-9]{3,10}(?:-[A-Z0-9]{3,10}){1,3}$/

/**
 * `codex login --device-auth` output so far → {url, code, minutes} once both the address and the code are printed,
 * else null. The colours are taken off first. minutes: how long the code lasts as it says (15 when it does not say).
 */
export function parseDeviceAuth(text) {
  const t = String(text ?? '').replace(ANSI_RE, '')
  const url = (/(https:\/\/\S+)/.exec(t) ?? [])[1]?.replace(/[).,]+$/, '')
  const code = (/one-time code[^\n]*\n\s*([A-Z0-9]{3,10}(?:-[A-Z0-9]{3,10}){1,3})\s*$/im.exec(t) ?? [])[1]
  if (!url || !code || !CODEX_LOGIN_URL_RE.test(url) || !CODEX_LOGIN_CODE_RE.test(code)) return null
  const m = /expires in (\d{1,3}) minute/i.exec(t)
  return { url, code, minutes: m ? Math.max(1, Math.min(60, Number(m[1]))) : 15 }
}

/** The last line a failed sign-in printed, for the page: no colours, 200 characters. */
export function lastWords(text) {
  const lines = String(text ?? '').replace(ANSI_RE, '').split('\n').map((l) => l.trim()).filter(Boolean)
  return (lines.at(-1) ?? '').slice(0, 200)
}
