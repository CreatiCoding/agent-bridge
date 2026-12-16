// 가상 화면 조작 (REQ-F-935): install, the session's MCP entry, the risk check, and the adapter on a real Xvfb.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'
import { spawn, spawnSync } from 'node:child_process'
import { ADAPTER, OPENDIVE, REQUIREMENTS, BUILD_REQUIREMENTS, deskCli, deskInstalled, deskPaths, deskServer, installDesk } from '../../agent/desk.mjs'
import { bridgeSelfCall, riskyCall } from '../../agent/guard.mjs'

const tmp = (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-desk-'))
  // Runs before the hooks that end what still writes here: a throw would keep those from running.
  t.after(() => {
    try {
      fs.rmSync(d, { recursive: true, force: true })
    } catch {}
  })
  return d
}

test('꺼져 있거나 설치가 덜 됐거나 리눅스가 아니면 세션에 screen 서버가 없다 (AC-1871)', (t) => {
  const d = tmp(t)
  const p = deskPaths(d)
  assert.equal(deskServer(d, 'linux'), null)
  fs.mkdirSync(path.dirname(p.python), { recursive: true })
  fs.writeFileSync(p.python, '')
  fs.writeFileSync(p.on, '')
  assert.equal(deskServer(d, 'linux'), null, 'done 이 없으면 설치가 끝나지 않은 것')
  fs.writeFileSync(p.done, '/usr/bin/python3.0')
  assert.equal(deskServer(d, 'linux'), null, '다른 Python 으로 설치한 것은 다시 설치한다')
  fs.writeFileSync(p.done, fs.realpathSync(p.python))
  assert.equal(deskServer(d, 'darwin'), null)
  const s = deskServer(d, 'linux')
  assert.deepEqual([s.command, s.args], [p.python, ['-s', p.adapter, p.src]])
  assert.equal(fs.readFileSync(p.adapter, 'utf8'), ADAPTER)
  fs.writeFileSync(p.adapter, 'changed')
  deskServer(d, 'linux')
  assert.equal(fs.readFileSync(p.adapter, 'utf8'), ADAPTER, '바뀐 어댑터는 다시 쓴다')
})

test('SHA-256 이 다르면 설치하지 않고 켜지도 않는다 (AC-1872)', async (t) => {
  const d = tmp(t)
  const ran = []
  const install = (dir) => installDesk(dir, { fetch: async () => new Response('other'), run: async (b) => ran.push(b) })
  await assert.rejects(install(d), /SHA-256/)
  assert.deepEqual(ran, ['Xvfb', 'python3'])
  assert.equal(deskInstalled(deskPaths(d)), false)
  assert.equal(await deskCli(['on'], { stateDir: d, platform: 'linux', say: () => {}, install }), 1)
  assert.equal(fs.existsSync(deskPaths(d).on), false)
  assert.equal(await deskCli(['on'], { stateDir: d, platform: 'darwin', say: () => {}, install }), 1)
})

test('받는 것은 모두 판과 해시로 고정', () => {
  assert.match(OPENDIVE.commit, /^[0-9a-f]{40}$/)
  for (const l of (BUILD_REQUIREMENTS + REQUIREMENTS).trim().split('\n')) assert.match(l, /^[\w-]+==[\d.]+( --hash=sha256:[0-9a-f]{64})+$/)
})

test('가상 화면에서 실행하거나 치는 글은 셸 명령처럼 본다 (AC-1873)', () => {
  const at = { cwd: '/home/u/p', home: '/home/u' }
  const open = (...command) => ({ name: 'mcp__bridge_screen__open', input: { command } })
  const type = (...texts) => ({ name: 'mcp__bridge_screen__act', input: { actions: texts.map((text) => ({ kind: 'type', text })) } })
  assert.ok(riskyCall(open('bash', '-c', 'sudo id'), at))
  assert.ok(riskyCall(type('git push -f\n'), at))
  assert.ok(riskyCall(type('cat ~/.s', 'sh/id_ed25519\n'), at), '나눠 친 것도 이어서 본다')
  assert.ok(bridgeSelfCall(type('node agent.mjs trust on\n')))
  const act = (...actions) => ({ name: 'mcp__bridge_screen__act', input: { actions: actions.map(([kind, v]) => ({ kind, [kind === 'key' ? 'key' : 'text']: v })) } })
  assert.ok(riskyCall(act(['type', 'ls'], ['key', 'enter'], ['type', 'sudo id']), at))
  assert.ok(riskyCall(act(['type', 'ls'], ['click'], ['type', 'sudo id']), at))
  assert.ok(riskyCall(act(['type', 'su'], ['click', 'X'], ['type', 'do id']), at))
  assert.ok(riskyCall(act(['type', 'sux'], ['key', 'backspace'], ['key', 'd'], ['type', 'o id']), at))
  assert.ok(bridgeSelfCall(act(['type', 'node agent.mjs'], ['key', 'space'], ['type', 'trust on\n'])))
  assert.ok(bridgeSelfCall({ name: 'Bash', input: { command: 'touch ~/.claude-bridge/desk/on' } }))
  assert.equal(riskyCall(act(['click'], ['type', '홍길동'], ['key', 'tab'], ['type', 'a@b.c'], ['key', 'enter']), at), null)
  assert.ok(riskyCall({ name: 'mcp__screen__open', input: { path: '/home/u/.ssh/id_rsa' } }, at), '이름이 비슷한 남의 서버는 전처럼')
  assert.equal(riskyCall(open('google-chrome', 'http://localhost:3000'), at), null)
  assert.equal(riskyCall(type('안녕하세요'), at), null)
  assert.equal(riskyCall({ name: 'mcp__bridge_screen__act', input: { actions: [{ kind: 'click', x: 1, y: 1 }] } }, at), null)
  assert.equal(riskyCall({ name: 'mcp__bridge_screen__screenshot', input: {} }, at), null)
})

// The real thing: needs an installed desk (CB_DESK_STATE=<state folder>, e.g. ~/.claude-bridge) and Chrome.
const real = process.env.CB_DESK_STATE
test('실제 화면: 한글·영문 입력, 거절, 끝날 때 정리 (AC-1874)', { skip: !real && 'CB_DESK_STATE 가 없음', timeout: 90_000 }, async (t) => {
  const d = tmp(t)
  // The page names the window after what was typed, which a second program on the screen can read.
  fs.writeFileSync(path.join(d, 'p.html'), '<!doctype html><meta charset=utf-8><title>-</title><input autofocus style="position:fixed;inset:0;font-size:40px" oninput="document.title=this.value">')
  const p = deskPaths(real)
  const file = path.join(d, 'adapter.py')
  fs.writeFileSync(file, ADAPTER)
  const child = spawn(p.python, ['-s', file, p.src], { env: { ...process.env, TMPDIR: d }, stdio: ['pipe', 'pipe', 'inherit'] })
  t.after(() => child.kill('SIGKILL'))
  const lines = readline.createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  let id = 0
  const call = async (name, args = {}) => {
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } })}\n`)
    return JSON.parse((await lines.next()).value).result
  }
  const opened = await call('open', { command: ['google-chrome', `--app=file://${d}/p.html`] })
  assert.match(opened.content[0].text, /^started/)
  // More different characters than the keyboard has spare keys, so the keys change in the middle.
  const text = 'Hi! 안녕하세요 값 #1 다람쥐 헌 쳇바퀴에 타고파 ABCDEFG abcdefg 0123456789'
  const done = await call('act', { actions: [{ kind: 'click', x: 500, y: 500 }, { kind: 'type', text }] })
  assert.equal(done.content[0].text, 'done: click, type')
  assert.equal(done.content[1].mimeType, 'image/jpeg')
  if (process.env.CB_DESK_SHOT) fs.writeFileSync(process.env.CB_DESK_SHOT, Buffer.from(done.content[1].data, 'base64'))
  // Nothing of a call with a refused action is done, and it says so.
  for (const bad of [{ kind: 'type', text: 'rm -rf /' }, { kind: 'key', key: 'nokey' }, { kind: 'click', x: 2000, y: 1 }, { kind: 'click' }, { kind: 'wait', ms: '500' }, { kind: 'scroll', amount: 1.5 }]) {
    const r = await call('act', { actions: [{ kind: 'type', text: 'X' }, bad] })
    assert.equal(r.isError, true, JSON.stringify(bad))
  }
  const dir = path.join(d, fs.readdirSync(d).find((f) => f.startsWith('cb-screen-')))
  const py = `import os,glob\nfrom Xlib import display\nd=display.Display()\ndef w(x):\n  n=x.get_full_property(d.intern_atom('_NET_WM_NAME'),0)\n  if n: print(n.value if isinstance(n.value,str) else bytes(n.value).decode())\n  for c in x.query_tree().children: w(c)\nw(d.screen().root)`
  const xvfb = spawnSync('pgrep', ['-af', `Xvfb .*${dir}`], { encoding: 'utf8' }).stdout
  assert.ok(xvfb, 'Xvfb 가 떠 있음')
  const DISPLAY = / (:\d+) /.exec(xvfb)[1]
  const titles = spawnSync(p.python, ['-c', py], { encoding: 'utf8', env: { ...process.env, DISPLAY, XAUTHORITY: path.join(dir, 'xauth') } })
  assert.ok(titles.stdout.split('\n').includes(text), titles.stdout + titles.stderr)
  const stranger = spawnSync(p.python, ['-c', py], { encoding: 'utf8', env: { ...process.env, DISPLAY, XAUTHORITY: '/dev/null' } })
  assert.notEqual(stranger.status, 0, '쿠키가 없으면 화면에 붙지 못함')
  assert.ok(Number(DISPLAY.slice(1)) >= 100, '데스크톱이 쓰는 번호를 피함')
  child.stdin.end()
  await new Promise((r) => child.once('exit', r))
  assert.equal(spawnSync('pgrep', ['-f', dir]).status, 1, '남은 프로세스가 없음')
  assert.equal(fs.existsSync(dir), false)
})

test('실제 화면: 치는 도중 다른 창이 키보드를 가져가면 멈추고 알린다 (AC-1874)', { skip: !real && 'CB_DESK_STATE 가 없음', timeout: 60_000 }, async (t) => {
  const d = tmp(t)
  const p = deskPaths(real)
  fs.writeFileSync(path.join(d, 'adapter.py'), ADAPTER)
  // A window of its own that takes the keyboard while Screen.type is going on.
  fs.writeFileSync(path.join(d, 'steal.py'), `import sys,threading,time
sys.path.insert(0,${JSON.stringify(d)})
import adapter
s=adapter.Screen(); s.start()
from Xlib import X,display
def win():
  d=display.Display(); w=d.screen().root.create_window(0,0,50,50,0,X.CopyFromParent); w.map(); d.sync(); time.sleep(.2); d.set_input_focus(w,X.RevertToNone,X.CurrentTime); d.sync(); return d
a=win(); keep=[]
threading.Timer(.5,lambda: keep.append(win())).start()
try: s.type('x'*200); print('typed all')
except adapter.Refused as e: print(e)
`)
  const r = spawnSync(p.python, [path.join(d, 'steal.py')], { encoding: 'utf8', env: { ...process.env, PYTHONPATH: p.src, TMPDIR: d } })
  assert.match(r.stdout, /^stopped after \d+ of 200 characters: another window/, r.stdout + r.stderr)
})

/** An adapter of its own, and what it answers by id. */
function adapter(t, env = {}) {
  const d = tmp(t)
  const p = deskPaths(real)
  const file = path.join(d, 'adapter.py')
  fs.writeFileSync(file, ADAPTER)
  const child = spawn(p.python, ['-s', file, p.src], { env: { ...process.env, TMPDIR: d, ...env }, stdio: ['pipe', 'pipe', 'inherit'] })
  t.after(() => child.kill('SIGKILL'))
  const got = new Map()
  readline.createInterface({ input: child.stdout }).on('line', (l) => got.set(JSON.parse(l).id, JSON.parse(l)))
  const send = (m) => child.stdin.write(`${JSON.stringify(m)}\n`)
  const answer = async (id, ms = 20_000) => {
    for (const end = Date.now() + ms; Date.now() < end && !got.has(id); ) await sleep(50)
    return got.get(id)
  }
  return { d, child, got, send, answer, call: (id, name, args) => (send({ id, method: 'tools/call', params: { name, arguments: args } }), answer(id)) }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const skip = !real && 'CB_DESK_STATE 가 없음'

test('실제 화면: 어댑터가 SIGKILL 로 죽어도 연 것과 임시 폴더가 남지 않는다 (AC-1874)', { skip, timeout: 60_000 }, async (t) => {
  const a = adapter(t)
  await a.call(1, 'open', { command: ['google-chrome', 'about:blank'] })
  // Through a shell its profile is found by CHROME_CONFIG_HOME alone, and is not on its command line.
  await a.call(3, 'open', { command: ['bash', '-c', 'google-chrome --no-first-run about:blank'] })
  // Neither on the screen nor in the program's own process group.
  await a.call(2, 'open', { command: ['sh', '-c', `setsid sleep 7${process.pid} & sleep 60`] })
  // As Chrome does, these carry nothing of the folder's name; the last is a child whose parent ends first.
  await a.call(4, 'open', { command: ['env', '-i', 'sleep', `7${process.pid}`] })
  await a.call(5, 'open', { command: ['env', '-i', 'sh', '-c', `setsid sleep 7${process.pid} & sleep 60`] })
  const left = () => spawnSync('pgrep', ['-af', `${a.d}/cb-screen-|sleep 7${process.pid}`], { encoding: 'utf8' }).stdout
  assert.equal(left().match(/^\d+ sleep 7/gm)?.length, 3)
  a.child.kill('SIGKILL')
  for (let i = 0; i < 80 && (left() || fs.readdirSync(a.d).some((f) => f.startsWith('cb-screen-'))); i++) await sleep(100)
  assert.equal(left(), '')
  await sleep(1000)
  assert.deepEqual(fs.readdirSync(a.d).filter((f) => f.startsWith('cb-screen-')), [], '다시 생기지도 않는다')
})

test('실제 화면: 연 프로그램은 사람의 버스·런타임 폴더·Chrome 프로필을 모르고, 어댑터의 Python 설정도 물려받지 않는다 (AC-1875)', { skip, timeout: 30_000 }, async (t) => {
  const a = adapter(t, { DBUS_SESSION_BUS_ADDRESS: 'unix:path=/person/bus', XDG_RUNTIME_DIR: '/person/run', WAYLAND_DISPLAY: 'wayland-0' })
  await a.call(1, 'open', { command: ['sh', '-c', `env > ${a.d}/env`] })
  const env = fs.readFileSync(path.join(a.d, 'env'), 'utf8')
  assert.doesNotMatch(env, /\/person\/|^WAYLAND_DISPLAY=|^PYTHONNOUSERSITE=|opendive/m)
  for (const k of ['DBUS_SESSION_BUS_ADDRESS', 'XDG_RUNTIME_DIR', 'CHROME_CONFIG_HOME']) assert.match(env, new RegExp(`^${k}=.*/cb-screen-`, 'm'))
})

test('실제 화면: 도중에 취소하면 남은 동작을 하지 않고, 그동안에도 ping 에 답한다 (AC-1876)', { skip, timeout: 30_000 }, async (t) => {
  const a = adapter(t)
  await a.call(1, 'screenshot', {})
  a.send({ id: 2, method: 'tools/call', params: { name: 'act', arguments: { actions: [{ kind: 'wait', ms: 9000 }, { kind: 'wait', ms: 9000 }] } } })
  a.send({ id: 3, method: 'ping' })
  assert.ok(await a.answer(3, 1000))
  a.send({ method: 'notifications/cancelled', params: { requestId: 2 } })
  a.send({ id: 4, method: 'tools/call', params: { name: 'screenshot', arguments: {} } })
  assert.ok(await a.answer(4, 2000), '다음 호출이 바로 된다')
  assert.equal(a.got.has(2), false)
})
