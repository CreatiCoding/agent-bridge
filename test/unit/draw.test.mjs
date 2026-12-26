// REQ-F-936: 그림판. The strokes are fractions of the board and are drawn again at any size; the composer's pencil
// opens the board and the drawing goes as a picture.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { addPoint, boardAspect, drawStroke, drawStrokes, ERASER, hasInk, outSize, OUT_MAX, PAPER, SIZES } from '../../ui/src/lib/draw.ts'

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8')

// A 2D context that writes down what it is told.
function recorder() {
  const calls = []
  const g = { calls, fillStyle: '', strokeStyle: '', lineWidth: 0, lineCap: 'butt', lineJoin: 'miter' }
  for (const m of ['fillRect', 'beginPath', 'moveTo', 'lineTo', 'quadraticCurveTo', 'arc', 'fill', 'stroke'])
    g[m] = (...a) => calls.push([m, ...a, m === 'fill' ? g.fillStyle : m === 'stroke' ? `${g.strokeStyle}/${g.lineWidth}` : undefined].filter((x) => x !== undefined))
  return g
}

test('판 모양은 0.6~1.8 사이, 보내는 그림은 긴 변 1568px', () => {
  assert.equal(boardAspect(800, 400), 1.8)
  assert.equal(boardAspect(300, 900), 0.6)
  assert.equal(boardAspect(400, 300), 4 / 3)
  assert.equal(boardAspect(0, 0), 4 / 3)
  assert.deepEqual(outSize(4 / 3), { w: OUT_MAX, h: 1176 })
  assert.deepEqual(outSize(0.75), { w: 1176, h: OUT_MAX })
  assert.equal(OUT_MAX, 1568)
})

test('점은 판 안으로 잘리고, 반 픽셀보다 가까운 점은 버린다', () => {
  const s = { color: '#000', size: SIZES[1], erase: false, pts: [] }
  assert.equal(addPoint(s, -0.2, 1.4, 500), true)
  assert.deepEqual(s.pts, [0, 1])
  assert.equal(addPoint(s, 0.0005, 1, 500), false)
  assert.equal(addPoint(s, 0.01, 1, 500), true)
  assert.deepEqual(s.pts, [0, 1, 0.01, 1])
})

test('한 번 누른 것은 점, 그은 것은 둥근 선, 지우개는 종이색', () => {
  const g = recorder()
  drawStroke(g, { color: '#e5484d', size: 0.01, erase: false, pts: [0.5, 0.5] }, 1000, 500)
  assert.deepEqual(g.calls, [['beginPath'], ['arc', 500, 250, 5, 0, Math.PI * 2], ['fill', '#e5484d']])
  const h = recorder()
  drawStroke(h, { color: '#000', size: ERASER, erase: true, pts: [0, 0, 0.5, 0.5, 1, 1] }, 100, 100)
  assert.equal(h.lineCap, 'round')
  assert.deepEqual(h.calls.map((c) => c[0]), ['beginPath', 'moveTo', 'quadraticCurveTo', 'lineTo', 'stroke'])
  assert.deepEqual(h.calls.at(-1), ['stroke', `${PAPER}/4`])
  assert.deepEqual(h.calls[2], ['quadraticCurveTo', 50, 50, 75, 75])
})

test('그림 전체는 흰 종이부터 칠한다, 지우개만 있으면 그린 것이 없다', () => {
  const g = recorder()
  drawStrokes(g, [], 200, 100)
  assert.deepEqual(g.calls, [['fillRect', 0, 0, 200, 100]])
  assert.equal(g.fillStyle, PAPER)
  assert.equal(hasInk([]), false)
  assert.equal(hasInk([{ color: '#000', size: ERASER, erase: true, pts: [0, 0, 1, 1] }]), false)
  assert.equal(hasInk([{ color: '#000', size: SIZES[0], erase: false, pts: [0.2, 0.2] }]), true)
})

test('입력칸의 연필이 그림판을 열고, 보내기는 그림을 붙인 뒤 composer.submit 으로 보낸다', () => {
  const c = read('ui/src/components/composer.tsx')
  assert.match(c, /id: 'draw',\s+builtin: true,\s+render: \(\) => <IconButton icon="edit" label="그림 그리기"[^\n]*disabled=\{!!disabled \|\| sending\}/)
  assert.match(c, /if \(submitting\.current\) return \(toast\('보내는 중이에요/)
  // The pencil sits before the microphone.
  assert.ok(c.indexOf("id: 'draw'") < c.indexOf("id: 'mic'"))
  assert.match(c, /<DrawPad open=\{drawing\}[^\n]*onAttach=\{\(img\) => addDrawn\(img, false\)\} onSend=\{\(img\) => addDrawn\(img, true\)\}/)
  assert.match(c, /if \(images\.length >= 8\) return \(toast/)
  assert.match(c, /if \(!sendDrawn\.current\) return\n\s+sendDrawn\.current = false\n\s+void send\(\)\n\s+\}, \[images\]\)/)
  // A composer built again (a phone turned round crosses 744px) opens the board again with the same strokes.
  assert.match(c, /useState\(\(\) => padOpenFor\(session\.id\)\)/)
  const p = read('ui/src/components/draw-pad.tsx')
  assert.match(p, /const KEEP_MS = 3000/)
  // Only across 744px: back to the list and in again within the wait does not open it.
  assert.match(p, /kept\.wide !== wideNow\(\)/)
  // Measured again (not reshaped) when the window changes size.
  assert.match(p, /addEventListener\('resize', again\)/)
  // A board taken away while asking cancels the question (the one built again would cover it).
  assert.match(p, /if \(asking\.current && dialogTitle\(\) === ASK\) cancelDialog\(\)/)
  assert.match(p, /if \(img && then\(img\)\) kept = null/)
  assert.match(p, /toDataURL\('image\/png'\)/)
  assert.match(p, /const ASK = '그린 것을 버릴까요\?'/)
  assert.match(p, /confirmDialog\(ASK, /)
  assert.match(p, /disabled=\{!ink\} onClick=\{\(\) => finish\(onSend\)\}/)
  assert.match(read('ui/src/styles.css'), /\.draw-board \{[^}]*touch-action: none/)
})
