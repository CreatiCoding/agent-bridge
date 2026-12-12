// What a folder can call with a
// slash, and how often each was called across every conversation on this Mac.
/**
 * The skills and slash commands a session can use, and how often the person called each one themselves.
 *
 * Available: the user's (~/.claude/skills, ~/.claude/commands), the project's (.claude/ in the folder and
 * every folder above it), and those of enabled plugins (named plugin:skill).
 *
 * Called directly: a `<command-name>/name</command-name>` in a person's message, or a Skill call whose name is
 * in the person's message just before it. Any other Skill call was Claude's own choice ("자동으로 쓰인").
 * A person's message excludes system reminders, tool results, skill bodies (isMeta) and compaction summaries.
 * Counted over every conversation in ~/.claude/projects, reading each file only from where it was left.
 */
import { createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'

/** `user-invocable: false`: a skill only Claude calls, not one to offer in the chip. */
function hiddenFromUser(file        )          {
  try {
    const fm = /^---\n([\s\S]*?)\n---/.exec(readFileSync(file, 'utf8').slice(0, 4000))?.[1] ?? ''
    return /^user-invocable:\s*false\s*$/m.test(fm)
  } catch {
    return false
  }
}

/** One front matter value: a block (`>` folded or `|` literal) joins the lines indented under it (78), a plain one loses its quotes. */
function frontmatterValue(fm        , key        , max        )                     {
  const block = new RegExp(`^${key}:\\s*[>|][-+]?\\s*\\n((?:[ \\t]+.*(?:\\n|$))+)`, 'm').exec(fm)
  if (block) {
    const d = block[1] .split('\n').map((l) => l.trim()).filter(Boolean).join(' ')
    return d ? d.slice(0, max) : undefined
  }
  const d = new RegExp(`^${key}:[ \\t]*(.+)$`, 'm').exec(fm)?.[1]?.trim().replace(/^["']|["']$/g, '')
  return d ? d.slice(0, max) : undefined
}

/** The row's description and argument hint (`argument-hint`, what Claude Code shows after the name), when the file has them. */
function frontmatterInfo(file        )                                                    {
  try {
    const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(readFileSync(file, 'utf8').slice(0, 4000))?.[1]?.replace(/\r\n/g, '\n') ?? ''
    const description = frontmatterValue(fm, 'description', 200)
    const argumentHint = frontmatterValue(fm, 'argument-hint', 80)
    return { ...(description ? { description } : {}), ...(argumentHint ? { argumentHint } : {}) }
  } catch {
    return {}
  }
}

/** Skills (<dir>/skills/<name>/SKILL.md) and commands (<dir>/commands/**\/*.md, nested as a:b) under one .claude-like folder. */
function scanDir(base        , source                     , prefix = '')              {
  const out              = []
  // A plugin's manifest may point its skills and commands at other folders (78).
  let manifestSkills           = []
  let manifestCommands           = []
  try {
    const m = JSON.parse(readFileSync(join(base, '.claude-plugin', 'plugin.json'), 'utf8'))
    const list = (v                    ) => (v === undefined ? [] : Array.isArray(v) ? v : [v])
    manifestSkills = list(m.skills).map((p) => join(base, p))
    manifestCommands = list(m.commands).map((p) => join(base, p))
  } catch {}
  // A SKILL.md at the top of the install folder is the plugin's own skill (78).
  if (existsSync(join(base, 'SKILL.md')) && !hiddenFromUser(join(base, 'SKILL.md'))) {
    const top = join(base, 'SKILL.md')
    out.push({ name: prefix + basename(base), kind: 'skill', source, ...frontmatterInfo(top) })
  }
  for (const skills of [join(base, 'skills'), ...manifestSkills]) {
    try {
      for (const n of readdirSync(skills)) {
        const f = join(skills, n, 'SKILL.md')
        if (existsSync(f) && !hiddenFromUser(f)) out.push({ name: prefix + n, kind: 'skill', source, ...frontmatterInfo(f) })
      }
    } catch {}
  }
  const walk = (dir        , ns          ) => {
    let names
    try {
      names = readdirSync(dir)
    } catch {
      return
    }
    for (const n of names) {
      const p = join(dir, n)
      let st
      try {
        st = statSync(p)
      } catch {
        continue
      }
      if (st.isDirectory()) walk(p, [...ns, n])
      else if (n.endsWith('.md')) out.push({ name: prefix + [...ns, n.slice(0, -3)].join(':'), kind: 'command', source, ...frontmatterInfo(p) })
    }
  }
  for (const c of [join(base, 'commands'), ...manifestCommands]) walk(c, [])
  return out
}

/** Everything callable from a session in `cwd`. */
export function availableSkills(cwd        , o                                        = {})              {
  const home = o.home ?? homedir()
  const claude = o.claudeDir ?? join(home, '.claude')
  const out              = [...scanDir(claude, 'user')]
  // The project's: the folder and every folder above it (Claude Code reads .claude/ up the tree).
  for (let d = resolve(cwd); ; d = dirname(d)) {
    if (d !== home) out.push(...scanDir(join(d, '.claude'), 'project'))
    if (d === dirname(d) || d === dirname(home)) break
  }
  // Enabled plugins, from where they are installed.
  try {
    const installed = JSON.parse(readFileSync(join(claude, 'plugins', 'installed_plugins.json'), 'utf8'))
    // Enabled: the user's settings, then each folder's .claude/settings.json and settings.local.json from the top
    // down to the session's folder; the nearest one that says something decides (false turns it off).
    let enabled
    const layer = (file        ) => {
      try {
        const e = (JSON.parse(readFileSync(file, 'utf8'))                                                ).enabledPlugins
        if (e) enabled = { ...(enabled ?? {}), ...e }
      } catch {}
    }
    layer(join(claude, 'settings.json'))
    const chain           = []
    for (let d = resolve(cwd); ; d = dirname(d)) {
      if (d !== home) chain.unshift(d)
      if (d === dirname(d) || d === dirname(home)) break
    }
    for (const d of chain) {
      layer(join(d, '.claude', 'settings.json'))
      layer(join(d, '.claude', 'settings.local.json'))
    }
    for (const [id, entries] of Object.entries(installed.plugins ?? {})) {
      if (enabled && enabled[id] !== true) continue
      // A plugin installed for one project belongs only to sessions in that project's folder.
      const here = resolve(cwd)
      const entry = [...entries].reverse().find((e) => e.scope !== 'project' || (e.projectPath && (here === resolve(e.projectPath) || here.startsWith(resolve(e.projectPath) + '/'))))
      if (entry?.installPath) out.push(...scanDir(entry.installPath, 'plugin', id.split('@')[0] + ':'))
    }
  } catch {}
  const seen = new Set        ()
  return out.filter((s) => (seen.has(s.name) ? false : (seen.add(s.name), true)))
}

/** Bump when the counting rules change; older counts are dropped. 3: counts inflated by a split character are dropped. */
const USAGE_VERSION = 4
/** Read a conversation this much at a time, letting the broker breathe in between. */
const CHUNK = 1024 * 1024
/** A name this short ("run", "docs", "loop") is an everyday word: only /name counts as calling it. */
const SHORT_NAME = 4

const REMINDER_RE = /<system-reminder>[\s\S]*?<\/system-reminder>/g
const wordHash = (w        ) => createHash('sha1').update(w.toLowerCase()).digest('hex').slice(0, 8)
/**
 * Words as skill names are written: ASCII letters, digits and - _ : kept together, anything else separates. So
 * "report" does not match "reporting", and "tap-review로" (Korean right after the name) still says tap-review.
 */
const words = (text        ) => [...new Set(text.toLowerCase().split(/[^a-z0-9_:\-]+/).filter(Boolean))]

/** The person's own words in a transcript entry, or undefined when it is not theirs. */
function ownText(entry                                                                                                  )                     {
  if (entry.type !== 'user' || entry.isMeta || entry.isCompactSummary) return undefined
  const c = entry.message?.content
  let text
  if (typeof c === 'string') text = c
  else if (Array.isArray(c)) {
    const blocks = c
    if (blocks.some((b) => b.type === 'tool_result')) return undefined
    text = blocks.filter((b) => b.type === 'text').map((b) => b.text ?? '').join('\n')
  } else return undefined
  const clean = text.replace(REMINDER_RE, '').trim()
  return clean || undefined
}

export class SkillUsage {
          path
          projects
          state

  constructor(o                                               = {}) {
    this.path = o.statePath ?? join(homedir(), '.claude-bridge', 'skill-usage.json')
    this.projects = o.projectsDir ?? join(homedir(), '.claude', 'projects')
    const fresh = ()             => ({ version: USAGE_VERSION, files: {}, direct: {}, auto: {} })
    try {
      const st = JSON.parse(readFileSync(this.path, 'utf8'))
      this.state = st.version === USAGE_VERSION ? st : fresh()
    } catch {
      this.state = fresh()
    }
  }

  counts()                                                                   {
    return { direct: this.state.direct, auto: this.state.auto }
  }

  /** Read what was added to every conversation since last time, a piece at a time, yielding in between. */
  async update()                {
    let dirs
    try {
      dirs = await readdir(this.projects)
    } catch {
      return
    }
    let changed = false
    for (const d of dirs) {
      let names
      try {
        names = (await readdir(join(this.projects, d))).filter((n) => n.endsWith('.jsonl'))
      } catch {
        continue
      }
      for (const n of names) {
        const file = join(this.projects, d, n)
        let size
        try {
          size = (await stat(file)).size
        } catch {
          continue
        }
        const st = (this.state.files[file] ??= { offset: 0 })
        if (size < st.offset) Object.assign(st, { offset: 0, lastWords: undefined })
        if (size === st.offset) continue
        await this.readFile(file, st, size)
        changed = true
      }
    }
    if (changed) this.save()
  }

          async readFile(file        , st           , size        )                {
    // Lines are cut in bytes (0x0A), and only whole lines are decoded: a piece boundary inside a multi-byte
    // character decoded on its own became U+FFFD, and its byte count pushed the offset past the file's end.
    let rest         = Buffer.alloc(0)
    let consumed = st.offset
    const stream = createReadStream(file, { start: st.offset, end: size - 1, highWaterMark: CHUNK })
    for await (const chunk of stream) {
      const buf = rest.length ? Buffer.concat([rest, chunk          ]) : (chunk          )
      const end = buf.lastIndexOf(0x0a)
      if (end < 0) {
        rest = buf
        continue
      }
      rest = buf.subarray(end + 1)
      consumed += end + 1
      let from = 0
      for (let nl = buf.indexOf(0x0a, from); nl !== -1 && nl <= end; nl = buf.indexOf(0x0a, from)) {
        this.line(buf.toString('utf8', from, nl), st)
        from = nl + 1
      }
      // One piece at a time: a hundred-MB conversation must not stop the broker.
      await new Promise((r) => setImmediate(r))
    }
    // Only whole lines count as read: a line still being written is read next time.
    st.offset = consumed
  }

          line(line        , st           )       {
    if (!line.includes('"user"') && !line.includes('"Skill"')) return
    let entry
    try {
      entry = JSON.parse(line)
    } catch {
      return
    }
    const own = ownText(entry)
    if (own !== undefined) {
      for (const m of own.matchAll(/<command-name>\/?([^<\s]+)<\/command-name>/g)) this.state.direct[m[1] ] = (this.state.direct[m[1] ] ?? 0) + 1
      st.lastWords = words(own).slice(0, 300).map(wordHash)
      return
    }
    if (entry.type !== 'assistant' || !Array.isArray(entry.message?.content)) return
    for (const b of entry.message .content                                                                        ) {
      if (b.type !== 'tool_use' || b.name !== 'Skill' || typeof b.input?.skill !== 'string') continue
      const name = b.input.skill.replace(/^\//, '')
      const short = name.split(':').pop()
      const said = new Set(st.lastWords ?? [])
      // A short, common name is only "called directly" as /name (counted above), never by being mentioned.
      const asked = short.length > SHORT_NAME && (said.has(wordHash(name)) || said.has(wordHash(short)))
      const bucket = asked ? this.state.direct : this.state.auto
      bucket[name] = (bucket[name] ?? 0) + 1
    }
  }

          save()       {
    try {
      mkdirSync(dirname(this.path), { recursive: true })
      writeFileSync(this.path, JSON.stringify(this.state))
    } catch {}
  }
}

/** The chip's menu: called directly (most first), used on Claude's own, the rest. */
export function skillMenu(skills             , counts                                                                  ) {
  const n = (map                        , s           ) => map[s.name] ?? 0
  const direct = skills.filter((s) => n(counts.direct, s) > 0).sort((a, b) => n(counts.direct, b) - n(counts.direct, a) || a.name.localeCompare(b.name))
  const auto = skills.filter((s) => !n(counts.direct, s) && n(counts.auto, s) > 0).sort((a, b) => n(counts.auto, b) - n(counts.auto, a) || a.name.localeCompare(b.name))
  const other = skills.filter((s) => !n(counts.direct, s) && !n(counts.auto, s)).sort((a, b) => a.name.localeCompare(b.name))
  const row = (s           , count        ) => ({ name: s.name, kind: s.kind, source: s.source, count, ...(s.description ? { description: s.description } : {}), ...(s.argumentHint ? { argumentHint: s.argumentHint } : {}) })
  return { direct: direct.map((s) => row(s, n(counts.direct, s))), auto: auto.map((s) => row(s, n(counts.auto, s))), other: other.map((s) => row(s, 0)) }
}

