// REQ-F-068 rule 4 (AC-1877): writing one conversation must not read the others, which froze typing on a phone.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'

/** The few IndexedDB calls the cache makes, noting what is read. */
function fakeDb() {
  const rows = new Map()
  const reads = []
  const ask = (result) => {
    const r = { result }
    queueMicrotask(() => r.onsuccess?.())
    return r
  }
  const store = {
    count: () => ask(rows.size),
    getAllKeys: () => ask([...rows.keys()]),
    get: (k) => (reads.push(k), ask(rows.get(k))),
    getAll: () => (reads.push('all'), ask([...rows.values()])),
    put: (v) => ask(void rows.set(v.sid, v)),
    delete: (k) => ask(void rows.delete(k)),
  }
  globalThis.indexedDB = { open: () => ask({ transaction: () => ({ objectStore: () => store }) }) }
  return { rows, reads }
}

const src = stripTypeScriptTypes(fs.readFileSync(new URL('../../ui/src/lib/cache.ts', import.meta.url), 'utf8'), { mode: 'transform' })

test('a conversation written again leaves the other 29 unread; the 31st drops only the oldest', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { rows, reads } = fakeDb()
  const { saveLog } = await import(`data:text/javascript,${encodeURIComponent(src)}`)
  for (let i = 0; i < 30; i++) rows.set(`s${i}`, { sid: `s${i}`, events: [{ seq: 1 }], older: false, at: 100 + i })
  const write = async (sid) => {
    saveLog(sid, [{ seq: 1 }, { seq: 2 }], false)
    t.mock.timers.tick(1500)
    for (let i = 0; i < 400; i++) await Promise.resolve()
  }
  await write('s5')
  assert.equal(rows.get('s5').events.length, 2)
  assert.deepEqual(reads, [])
  await write('new')
  assert.equal(rows.size, 30)
  assert.ok(!rows.has('s0') && rows.has('s1') && rows.has('new'))
  assert.ok(!reads.includes('all'))
})
