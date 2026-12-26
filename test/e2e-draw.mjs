// End-to-end check of 그림판 (REQ-F-936, AC-1879·AC-1880) on the public demo, against a local server (no Mac or
// agent). Draws with the mouse on a PC and with a finger on a phone, then sends or attaches. Needs playwright:
//   BRIDGE_DEMO=1 BRIDGE_ORIGIN=http://localhost:4399 PORT=4399 BRIDGE_DATA=/tmp/cb-draw <server binary>
//   PLAYWRIGHT=/path/to/node_modules/playwright/index.mjs SHOTS=<folder> node test/e2e-draw.mjs
const { chromium } = await import(process.env.PLAYWRIGHT)
const SITE = process.env.SITE || 'http://localhost:4399'
const shots = process.env.SHOTS
const ok = (cond, what) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${what}`)
  if (!cond) process.exitCode = 1
}
const browser = await chromium.launch(process.env.CHANNEL ? { channel: process.env.CHANNEL } : {})
const errors = []

async function open(viewport, touch) {
  const ctx = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch })
  const app = await ctx.newPage()
  app.on('pageerror', (e) => errors.push(e.message))
  await app.goto(SITE)
  await app.getByRole('button', { name: '데모로 둘러보기' }).click()
  await app.waitForFunction(() => document.querySelectorAll('[data-sid]').length >= 3, null, { timeout: 15000 })
  await app.getByRole('button', { name: '나중에' }).click({ timeout: 10000 }).catch(() => {})
  await app.locator('.srow', { hasText: '이 앱은 무엇을 하나요?' }).first().click()
  await app.locator('.inputbox textarea').waitFor({ timeout: 15000 })
  return app
}
// How many of the board's pixels are not white.
const inked = (app) =>
  app.locator('.draw-board').evaluate((c) => {
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
    let n = 0
    for (let i = 0; i < d.length; i += 4) if (d[i] < 200 || d[i + 1] < 200 || d[i + 2] < 200) n++
    return n
  })
// The sheet rises for 0.2 s when it opens: measured after that.
const box = async (app) => (await app.waitForTimeout(400), app.locator('.draw-board').boundingBox())

// The sheet's body does not scroll (the board and the tools fit) and 첨부만·보내기 are on screen.
const fits = async (app, H) => {
  const over = await app.locator('.draw-sheet .sheet-body').evaluate((b) => b.scrollHeight - b.clientHeight)
  const send = await app.locator('.draw-foot button', { hasText: '보내기' }).boundingBox()
  const only = await app.locator('.draw-foot button', { hasText: '첨부만' }).boundingBox()
  return over <= 1 && send.y + send.height <= H && only.y + only.height <= H
}

// ---- PC: windows of several sizes, then the mouse
{
  const app = await open({ width: 1920, height: 1080 }, false)
  for (const [w, h] of [[1920, 1080], [1440, 1000], [1366, 600], [1024, 700]]) {
    await app.setViewportSize({ width: w, height: h })
    await app.getByRole('button', { name: '그림 그리기' }).click()
    await app.locator('.draw-board').waitFor()
    const b = await box(app)
    ok(await fits(app, h), `${w}×${h}: 시트가 스크롤되지 않고 버튼이 보인다 (판 ${Math.round(b.width)}×${Math.round(b.height)})`)
    await app.keyboard.press('Escape')
    await app.locator('.draw-board').waitFor({ state: 'detached', timeout: 3000 })
  }
  // Made lower while open: the board shrinks with it.
  await app.setViewportSize({ width: 1440, height: 1000 })
  await app.getByRole('button', { name: '그림 그리기' }).click()
  await app.locator('.draw-board').waitFor()
  await app.setViewportSize({ width: 1440, height: 600 })
  await app.waitForTimeout(400)
  ok(await fits(app, 600), '열린 채로 1440×1000 → 1440×600 으로 줄여도 시트가 넘치지 않는다')
  await app.keyboard.press('Escape')
  await app.locator('.draw-board').waitFor({ state: 'detached', timeout: 3000 })
}
{
  const app = await open({ width: 1280, height: 820 }, false)
  const btns = await app.locator('.inputbar button').evaluateAll((bs) => bs.map((b) => b.getAttribute('aria-label')))
  ok(btns.includes('그림 그리기'), `입력줄에 연필 버튼 (${btns.join(', ')})`)
  await app.getByRole('button', { name: '그림 그리기' }).click()
  await app.locator('.draw-board').waitFor()
  ok(await app.getByRole('button', { name: '보내기', exact: true }).last().isDisabled(), '그리기 전에는 보내기가 꺼져 있다')
  const b = await box(app)
  ok(b.width > 600 && b.height > 300 && b.height <= 820 * 0.62 + 3, `판 크기 ${Math.round(b.width)}×${Math.round(b.height)}`)
  await app.mouse.move(b.x + 40, b.y + 40)
  await app.mouse.down()
  for (let i = 1; i <= 20; i++) await app.mouse.move(b.x + 40 + i * 20, b.y + 40 + Math.sin(i / 3) * 60 + i * 5)
  await app.mouse.up()
  await app.waitForTimeout(100)
  const n1 = await inked(app)
  ok(n1 > 500, `마우스로 그은 선이 판에 남는다 (${n1}px)`)
  await app.getByRole('button', { name: '빨강' }).click()
  await app.mouse.click(b.x + b.width - 60, b.y + b.height - 60)
  await app.waitForTimeout(100) // the board is painted on the next frame
  const red = await app.locator('.draw-board').evaluate((c) => {
    // Where the red pixels are, as CSS pixels from the board's corner.
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
    const s = c.clientWidth / c.width
    let n = 0, x = 0, y = 0
    for (let i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i + 1] < 120 && d[i + 2] < 120) (n++, (x += ((i / 4) % c.width) * s), (y += Math.floor(i / 4 / c.width) * s))
    return n ? { n, x: Math.round(x / n), y: Math.round(y / n), w: c.clientWidth, h: c.clientHeight } : null
  })
  ok(red && Math.abs(red.x - (red.w - 59)) <= 2 && Math.abs(red.y - (red.h - 59)) <= 2, `빨강을 고르고 누른 자리에 빨간 점 ${JSON.stringify(red)}`)
  await app.getByRole('button', { name: '되돌리기' }).click()
  await app.waitForTimeout(100)
  ok((await inked(app)) === n1, '되돌리기는 마지막 획만 지운다')
  if (shots) await app.screenshot({ path: `${shots}/draw-pc.png` })
  // Closing with something drawn asks first.
  await app.keyboard.press('Escape')
  await app.getByText('그린 것을 버릴까요?').waitFor({ timeout: 3000 })
  await app.getByRole('button', { name: '취소' }).click()
  ok(await app.locator('.draw-board').isVisible(), '버리기를 물어서 취소하면 그림이 남는다')
  // The demo refuses pictures: what is checked is that 보내기
  // sends the message with the drawing in it, and that a refused send keeps it attached.
  const said = app.waitForRequest((r) => /\/api\/sessions\/[^/]+\/say$/.test(r.url()) && r.method() === 'POST', { timeout: 10000 })
  await app.getByRole('button', { name: '보내기', exact: true }).last().click()
  await app.locator('.draw-board').waitFor({ state: 'detached', timeout: 5000 })
  ok(true, '보내기를 누르면 그림판이 닫힌다')
  const body = (await said).postDataJSON()
  // A real server takes a message of up to 6MB (api3.go); a drawing is far below that.
  ok(body.images[0].data.length < 1_000_000, `그림은 1MB 아래 (${body.images[0].data.length}바이트)`)
  ok(body.images?.length === 1 && body.images[0].data.startsWith('data:image/png;base64,'), `보내기는 그림 한 장을 담아 바로 보낸다 (${JSON.stringify(Object.keys(body))})`)
  // The demo refuses it, by its picture rule or by its small body limit (demo.go).
  await app.locator('.toast', { hasText: /데모에서는 그림이나 영상을 보낼 수 없어요|요청이 너무 큽니다/ }).first().waitFor({ timeout: 5000 })
  ok((await app.locator('.attach-row img').count()) === 1, '보내지 못하면 그림이 첨부 줄에 남는다')
  if (shots) await app.screenshot({ path: `${shots}/draw-pc-sent.png` })
}

// ---- phone: a finger, then 첨부만
{
  const app = await open({ width: 390, height: 844 }, true)
  await app.getByRole('button', { name: '그림 그리기' }).click()
  await app.locator('.draw-board').waitFor()
  const b = await box(app)
  ok(b.width > 300 && b.y + b.height < 844, `폰에서 판이 화면 안에 (${Math.round(b.width)}×${Math.round(b.height)})`)
  ok(await fits(app, 844), '폰에서 시트가 스크롤되지 않고 첨부만·보내기가 화면 안에')
  const cdp = await app.context().newCDPSession(app)
  const pt = (i) => [{ x: b.x + 30 + i * 12, y: b.y + 30 + i * 9 }]
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pt(0) })
  for (let i = 1; i <= 18; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pt(i) })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await app.waitForTimeout(150)
  const n = await inked(app)
  ok(n > 300, `손가락으로 그은 선이 남는다 (${n}px)`)
  const scrolled = await app.evaluate(() => document.scrollingElement.scrollTop)
  ok(scrolled === 0, '그리는 동안 페이지가 움직이지 않는다')
  if (shots) await app.screenshot({ path: `${shots}/draw-phone.png` })
  // Turned round, the board shrinks to the height instead of growing past the screen.
  await app.setViewportSize({ width: 844, height: 390 })
  await app.waitForTimeout(600)
  const r = await app.locator('.draw-board').boundingBox({ timeout: 3000 }).catch(() => null)
  ok(r && r.height <= 390 * 0.62 + 3, `폰을 돌려도 그림판이 남고 판이 낮아진다 (${r ? `${Math.round(r.width)}×${Math.round(r.height)}` : '없음'})`)
  ok(r && (await inked(app)) > 20, '돌린 뒤에도 그린 것이 남는다')
  if (shots) await app.screenshot({ path: `${shots}/draw-phone-turned.png` })
  // A phone on its side with the address bar showing is lower still.
  await app.setViewportSize({ width: 844, height: 340 })
  await app.waitForTimeout(400)
  ok(await fits(app, 340), '844×340 에서도 시트가 넘치지 않는다')
  await app.setViewportSize({ width: 390, height: 844 })
  await app.waitForTimeout(600)
  ok((await inked(app)) > 300, '다시 세워도 그린 것이 남는다')
  // Turned while "버릴까요?" is up: the question goes, the board and its strokes stay.
  await app.locator('.draw-sheet .sheet-head button[aria-label="닫기"]').click()
  await app.getByText('그린 것을 버릴까요?').waitFor({ timeout: 3000 })
  await app.setViewportSize({ width: 844, height: 390 })
  await app.waitForTimeout(600)
  ok((await app.getByText('그린 것을 버릴까요?').count()) === 0 && (await app.locator('.draw-board').count()) === 1, '묻는 중에 돌리면 물음은 사라지고 그림판은 남는다')
  await app.setViewportSize({ width: 390, height: 844 })
  await app.waitForTimeout(600)
  ok((await inked(app)) > 300, '그 뒤 다시 세워도 그린 것이 남는다')
  await app.getByRole('button', { name: '첨부만' }).click()
  await app.locator('.draw-board').waitFor({ state: 'detached', timeout: 5000 })
  const att = await app.locator('.attach-row img').getAttribute('src')
  ok(att?.startsWith('data:image/png;base64,'), '첨부만은 PNG 그림을 첨부 줄에 둔다')
  const size = await app.locator('.attach-row img').evaluate((i) => [i.naturalWidth, i.naturalHeight])
  ok(Math.max(...size) === 1568, `보내는 그림의 긴 변 1568px (${size.join('×')})`)
  if (shots) await app.screenshot({ path: `${shots}/draw-phone-attached.png` })
}

ok(!errors.length, `페이지 오류 없음 ${errors.join(' | ')}`)
await browser.close()
