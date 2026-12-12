// The "/" menu of the input box (REQ-F-153): which skills and commands to offer for what is typed.

export interface SlashSkill {
  name: string
  kind?: string
  description?: string
  /** The skill's `argument-hint`, shown after its name and after the cursor once it is picked. */
  argumentHint?: string
  count?: number
}

/** A skill, or a fold of every skill that shares a prefix (`prefix` ends with '-'; picking it types `/<prefix>`). */
export type SlashRow = { skill: SlashSkill } | { prefix: string; size: number }

/** Rows at most: enough for a family of a few dozen skills under one prefix; the menu scrolls. */
export const SLASH_MAX = 60
/** Skills sharing a prefix fold into one row in the unfiltered menu when there are this many. */
export const FOLD_AT = 5

/** `book-` for `book-tldr`; none for a plugin's `a:b` or a name without '-'. */
export const slashPrefix = (name: string) => (name.includes(':') || name.indexOf('-') < 1 ? '' : name.slice(0, name.indexOf('-') + 1))

/**
 * Nothing typed after "/": the menu in the order it came (called most first), with each prefix shared by FOLD_AT or
 * more skills folded into one row where its first member stood. Something typed: the names that start with it (or,
 * for a plugin's `plugin:skill`, whose skill part does), case ignored, in name order.
 */
export function slashRows(skills: SlashSkill[], q: string): SlashRow[] {
  const ql = q.toLowerCase()
  if (ql) {
    const starts = (s: SlashSkill) => {
      const n = s.name.toLowerCase()
      return n.startsWith(ql) || (n.includes(':') && n.slice(n.lastIndexOf(':') + 1).startsWith(ql))
    }
    return skills
      .filter(starts)
      .sort((a, b) => (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : a.name.toLowerCase() > b.name.toLowerCase() ? 1 : 0))
      .slice(0, SLASH_MAX)
      .map((skill) => ({ skill }))
  }
  const sizes = new Map<string, number>()
  for (const s of skills) {
    const p = slashPrefix(s.name)
    if (p) sizes.set(p, (sizes.get(p) ?? 0) + 1)
  }
  const out: SlashRow[] = []
  const folded = new Set<string>()
  for (const s of skills) {
    const p = slashPrefix(s.name)
    const size = p ? (sizes.get(p) ?? 0) : 0
    if (size < FOLD_AT) out.push({ skill: s })
    else if (!folded.has(p)) (folded.add(p), out.push({ prefix: p, size }))
  }
  return out.slice(0, SLASH_MAX)
}

/** What picking a row writes: a skill and a space, or a fold's prefix so the menu narrows to it. */
export const slashPick = (row: SlashRow) => ('skill' in row ? `/${row.skill.name} ` : `/${row.prefix}`)

/** The hint to show after the cursor: the text is just "/<name> " for a skill that has one. */
export function slashGhost(skills: SlashSkill[] | null, text: string): string | undefined {
  const m = /^\/([\w:-]+) $/.exec(text)
  if (!m || !skills) return undefined
  return skills.find((s) => s.name === m[1])?.argumentHint
}
