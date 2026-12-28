// AC-1881: a headless browser opened while the server was down is started again once the server is back (REQ-F-937).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { siteBack, siteAnswers } from '../../agent/guard.mjs'

const run = (looks) => {
  let s = { down: false, ups: 0 }
  return looks.map((up) => (s = siteBack(s, up)).restart)
}

test('siteBack: restarts once, at the second answer after the server was down', () => {
  assert.deepEqual(run([false, false, true, true, true, true]), [false, false, false, true, false, false])
})
test('siteBack: a server that was never down does not restart it', () => {
  assert.deepEqual(run([true, true, true]), [false, false, false])
})
test('siteBack: a server that goes down again starts the count over', () => {
  assert.deepEqual(run([false, true, false, true, true]), [false, false, false, false, true])
})
test('siteAnswers: 5xx and no connection are down; 200, a redirect and 401 are up', async () => {
  let status = 502
  const srv = http.createServer((q, r) => (r.writeHead(status, status === 302 ? { location: 'http://127.0.0.1:1/' } : {}), r.end('x')))
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  const site = `http://127.0.0.1:${srv.address().port}`
  assert.equal(await siteAnswers(site), false)
  for (status of [200, 302, 401]) assert.equal(await siteAnswers(site), true, String(status))
  await new Promise((r) => (srv.close(r), srv.closeAllConnections()))
  assert.equal(await siteAnswers(site), false)
})
