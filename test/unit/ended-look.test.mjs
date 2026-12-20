// Ended sessions are looked at rarely (REQ-F-386, AC-1878): each look starts a `has-session` process.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { lookDue, looked, ENDED_LOOKS, ENDED_LOOK_MS } from '../../agent/mux.mjs'

const STEP = 1500
/** The looks one session gets over `ms`, its terminal there or not as `up(now)` says. */
function run(s, from, ms, up) {
  const at = []
  for (let now = from; now < from + ms; now += STEP) {
    if (!lookDue(s, now)) continue
    at.push(now)
    const alive = up(now)
    looked(s, alive, now, () => 0)
    s.alive = alive
  }
  return at
}

test('a running session, or one not looked at yet, is looked at every time', () => {
  assert.equal(run({}, 1e6, 60_000, () => true).length, 40)
  assert.ok(lookDue({ alive: false }, 1e6), '에이전트가 막 떴을 때')
})

test('an ended session: a few quick looks, then one every 30 s', () => {
  const at = run({ alive: false }, 1e6, 120_000, () => false)
  assert.deepEqual(at.slice(0, ENDED_LOOKS), [1e6, 1e6 + STEP, 1e6 + 2 * STEP])
  for (let i = ENDED_LOOKS; i < at.length; i++) assert.equal(at[i] - at[i - 1], ENDED_LOOK_MS)
  assert.equal(at.length, ENDED_LOOKS + 3)
})

test('one failed look does not keep a running session shown as ended', () => {
  const s = { alive: true }
  const at = run(s, 1e6, 6000, (now) => now !== 1e6)
  assert.equal(at.length, 4)
  assert.equal(s.alive, true)
  assert.equal(s.endedLooks, 0)
})

test('the wait starts at a random point, never longer than 30 s', () => {
  for (const [r, wait] of [[0, ENDED_LOOK_MS], [0.5, ENDED_LOOK_MS / 2], [0.999, 30]]) {
    const s = { alive: false, endedLooks: ENDED_LOOKS - 1 }
    looked(s, false, 1e6, () => r)
    assert.ok(!lookDue(s, 1e6 + wait - 1), String(r))
    assert.ok(lookDue(s, 1e6 + wait), String(r))
  }
})

test('opening a session again looks often at once, and a resting one still says its status', () => {
  const src = fs.readFileSync(new URL('../../agent/agent.mjs', import.meta.url), 'utf8')
  assert.match(src, /async function launch\(sid, s, claudeArgs\) \{[^}]*s\.endedLooks = 0/)
  assert.match(src, /if \(lookDue\(s\)\) await watch\(sid, s\)\s+else publish\(sid, s\)/)
})
