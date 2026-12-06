// The plan limits on a PC's app rail (REQ-F-858): Claude Code's and Codex's 5-hour and weekly use, stacked above
// the report, bell and settings buttons. They belong to the account, not to a session, so a wide screen shows them
// here once instead of beside every conversation's input.
// Drawn like a watch's activity rings around the runner's mark: the weekly limit on the outer ring, the 5-hour one
// inside it, so the rail's 52 px holds both without bars.
import { useTick } from '../kit'
import { type MenuEntry, openMenu } from '../kit/overlay'
import { clock } from '../lib/format'
import { NONE, useStore } from '../lib/store'
import type { Session } from '../lib/types'
import { type Limit, type RunnerUsage, railUsage, untilReset } from '../lib/rail-usage'

const level = (pct: number) => (pct >= 85 ? 'high' : pct >= 60 ? 'mid' : '')

/** The runner's mark in the ring's middle, on the 24-unit icon grid: an eight-ray burst for Claude, a prompt for Codex. */
const MARK: Record<RunnerUsage['id'], string> = {
  claude: 'M12 4v16M4 12h16M6.34 6.34l11.32 11.32M17.66 6.34L6.34 17.66',
  codex: 'M6.5 4.5h11a3.5 3.5 0 0 1 3.5 3.5v8a3.5 3.5 0 0 1 -3.5 3.5h-11a3.5 3.5 0 0 1 -3.5 -3.5v-8a3.5 3.5 0 0 1 3.5 -3.5zM7.5 9.5l2.5 2.5l-2.5 2.5M12.5 14.5h4',
}

/** As wide as the rail's 36 px buttons below it, so the ring lines up with the bell and settings icons. */
const SIZE = 36
const C = SIZE / 2
/** Outer (weekly) and inner (5-hour) rings: radius and stroke. */
const RINGS = [
  { r: 14, w: 2 },
  { r: 10.5, w: 2.5 },
] as const
/** The runner's mark in the middle, in px. */
const MARK_PX = 12

function Ring({ r, w, l }: { r: number; w: number; l: Limit }) {
  const len = 2 * Math.PI * r
  const pct = Math.min(100, Math.max(2, l.pct))
  return (
    <>
      <circle className="rail-ring-track" cx={C} cy={C} r={r} strokeWidth={w} />
      <circle
        className={`rail-ring-fill ${level(l.pct)}`}
        cx={C}
        cy={C}
        r={r}
        strokeWidth={w}
        strokeDasharray={`${(len * pct) / 100} ${len}`}
        transform={`rotate(-90 ${C} ${C})`}
      />
    </>
  )
}

function Row({ k, label, l, now }: { k: string; label: string; l: Limit; now: number }) {
  const left = untilReset(l.resetsAt, now)
  return (
    <span className={`rail-usage-row ${level(l.pct)}`} title={`${label} ${Math.round(l.pct)}%${l.resetsAt ? ` · ${clock(l.resetsAt)} 에 다시 차요` : ''}`}>
      <span className="rail-usage-k">{k}</span>
      <span className="rail-usage-v">{Math.round(l.pct)}%</span>
      {left ? <span className="rail-usage-left">{left} 뒤</span> : null}
    </span>
  )
}

/** The rings of one runner: the weekly limit outside, the 5-hour one inside (only one reported: that one outside). */
function Rings({ r }: { r: RunnerUsage }) {
  const rings = [r.week, r.fiveHour].filter((l): l is Limit => !!l)
  return (
    <svg className={`rail-ring ${r.id}`} width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden>
      {rings.map((l, i) => (
        <Ring key={i} r={RINGS[i].r} w={RINGS[i].w} l={l} />
      ))}
      <path className="rail-ring-mark" d={MARK[r.id]} transform={`translate(${C - MARK_PX / 2} ${C - MARK_PX / 2}) scale(${MARK_PX / 24})`} />
    </svg>
  )
}

export function RailUsage() {
  useTick(60_000)
  const now = Date.now()
  const sessions = useStore((st) => st.state?.sessions ?? NONE) as readonly Session[]
  const list = railUsage(sessions, now)
  if (!list.length) return null
  return (
    <div className="rail-usage" aria-label="사용량">
      {list.map((r) => (
        <div key={r.id} className="rail-usage-group" title={r.from ? `${r.name} 사용량 · 세션 "${r.from}" 이 알린 값` : `${r.name} 사용량`}>
          <Rings r={r} />
          {r.week ? <Row k="주" label={`${r.name} 주간`} l={r.week} now={now} /> : null}
          {r.fiveHour ? <Row k="5h" label={`${r.name} 5시간`} l={r.fiveHour} now={now} /> : null}
        </div>
      ))}
    </div>
  )
}

const most = (r: RunnerUsage) => Math.max(r.week?.pct ?? 0, r.fiveHour?.pct ?? 0)
const line = (name: string, l: Limit, now: number) => {
  const left = untilReset(l.resetsAt, now)
  return { label: `${name} ${Math.round(l.pct)}%`, hint: left ? `${left} 뒤 다시 차요` : undefined }
}

/**
 * The same limits on a phone's top bar (REQ-F-934): the rail is not there, so one button carries the rings of the
 * runner nearest its limit, and a tap lists every runner's numbers and when they fill again.
 */
export function TopUsage() {
  useTick(60_000)
  const now = Date.now()
  const sessions = useStore((st) => st.state?.sessions ?? NONE) as readonly Session[]
  const list = railUsage(sessions, now)
  if (!list.length) return null
  const top = list.reduce((a, b) => (most(b) > most(a) ? b : a))
  const label = `사용량 · ${list.map((r) => `${r.name} ${Math.round(most(r))}%`).join(' · ')}`
  const open = (el: HTMLElement) => {
    const items: MenuEntry[] = list.flatMap((r) => [
      { header: r.name },
      ...(r.week ? [line('주간', r.week, now)] : []),
      ...(r.fiveHour ? [line('5시간', r.fiveHour, now)] : []),
    ])
    openMenu(items, el, '사용량')
  }
  return (
    <span className="rail-usage top-usage">
      <button type="button" className="icon-btn" aria-label={label} title={label} onClick={(e) => open(e.currentTarget)}>
        <Rings r={top} />
      </button>
    </span>
  )
}
