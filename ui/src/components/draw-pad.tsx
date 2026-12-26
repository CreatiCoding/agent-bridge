// 그림판 (REQ-F-936): the pencil beside the microphone opens a board to draw on with a finger, a pen or the mouse.
// The drawing goes as a picture: 보내기 sends it at once (with what is written in the box), 첨부만 puts it with the
// other pictures so words can be added first. The strokes live in lib/draw.ts as fractions of the board, so the
// board can change size (a phone turned round) without losing or stretching them.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Button, IconButton, Segmented, wideNow } from '../kit'
import { cancelDialog, confirmDialog, dialogTitle, Sheet } from '../kit/overlay'
import { addPoint, boardAspect, COLORS, drawStrokes, ERASER, hasInk, outSize, SIZES, type Stroke } from '../lib/draw'

const ASK = '그린 것을 버릴까요?'
const COLOR_NAMES = ['검정', '빨강', '파랑', '초록', '주황']
const SIZE_NAMES = ['가늘게', '보통', '굵게'] as const
type SizeName = (typeof SIZE_NAMES)[number]

/** The drawing as a PNG at the size Claude reads in full (lib/draw.ts OUT_MAX). */
const toPicture = (strokes: Stroke[], aspect: number) => {
  const { w, h } = outSize(aspect)
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const g = c.getContext('2d')
  if (!g) return null
  drawStrokes(g, strokes, w, h)
  return { data: c.toDataURL('image/png'), name: `drawing-${Date.now()}.png` }
}

// The open board outlives its composer for a moment: crossing 744px (a phone turned round) builds the page's
// layout, and with it the composer, again. The new composer opens the board again with the same strokes when it
// comes within KEEP_MS for the same session on the other side of 744px; leaving any other way (back to the list
// and in again) does not bring it back.
const KEEP_MS = 3000
let kept: { key: string; strokes: Stroke[]; aspect: number; leftAt: number; wide: boolean } | null = null
const keptFor = (key: string) => (kept && kept.key === key && (!kept.leftAt || (Date.now() - kept.leftAt < KEEP_MS && kept.wide !== wideNow())) ? kept : null)
/** Whether a composer that has just been built for this session should open its board again. */
export const padOpenFor = (key: string) => !!keptFor(key)
/** How tall the board may be: the sheet's tallest (styles.css .sheet: 88% of the window, on a wide screen
 * min(760px, 86%)) less everything in it but the board (head, tools and buttons, which wrap on a phone, counting
 * what already overflows), and at most 62% of the window; with the body's inner width. */
const room = (c: HTMLCanvasElement) => {
  const sheet = c.closest<HTMLElement>('.sheet')
  const body = c.closest<HTMLElement>('.sheet-body')
  if (!sheet || !body) return null
  const H = window.innerHeight
  const sheetMax = window.innerWidth >= 744 ? Math.min(760, H * 0.86) : H * 0.88
  const chrome = sheet.offsetHeight - body.clientHeight + body.scrollHeight - c.offsetHeight
  const bs = getComputedStyle(body)
  // The body's inner width, not the board's: a board capped at the last opening would give its own.
  const wide = body.clientWidth - parseFloat(bs.paddingLeft) - parseFloat(bs.paddingRight)
  return { wide, tall: Math.max(24, Math.min(H * 0.62, sheetMax - chrome - 4)) }
}

export function DrawPad({ open, onClose, onAttach, onSend, withText, keepKey }: { open: boolean; onClose: () => void; onAttach: (img: { data: string; name: string }) => boolean; onSend: (img: { data: string; name: string }) => boolean; withText: boolean; keepKey: string }) {
  const [strokes, setStrokes] = useState<Stroke[]>([])
  const [color, setColor] = useState<string>(COLORS[0])
  const [size, setSize] = useState<SizeName>('보통')
  const [erase, setErase] = useState(false)
  const [aspect, setAspect] = useState(4 / 3)
  const [tallest, setTallest] = useState(0)
  const canvas = useRef<HTMLCanvasElement>(null)
  const live = useRef<{ id: number; stroke: Stroke } | null>(null)
  const frame = useRef(0)
  const strokesNow = useRef(strokes)
  strokesNow.current = strokes
  // While "그린 것을 버릴까요?" is up. A board taken away meanwhile (a phone turned round) cancels the question:
  // the board built again keeps the strokes, and would otherwise cover the question (both are scrims, the later on top).
  const asking = useRef(false)

  // Each opening starts on a clean board (or the one brought back) shaped for the room it has, measured once it is
  // on screen. The shape is kept while it is open, so a stroke is never stretched; when the window changes size
  // only how tall the board may be is measured again, and the board's width (.draw-board, min(100%, tallest ×
  // shape)) follows, so a window made lower or a phone turned round shrinks it instead of overflowing the sheet.
  useLayoutEffect(() => {
    if (!open) return
    const back = keptFor(keepKey)
    setStrokes(back ? back.strokes : [])
    setErase(false)
    live.current = null
    const c = canvas.current
    const r = c && room(c)
    if (!r) return
    const shape = back ? back.aspect : boardAspect(r.wide, r.tall)
    setAspect(shape)
    setTallest(r.tall)
    kept = { key: keepKey, strokes: back ? back.strokes : [], aspect: shape, leftAt: 0, wide: wideNow() }
    const again = () => {
      const r2 = canvas.current && room(canvas.current)
      if (r2) setTallest(r2.tall)
    }
    addEventListener('resize', again)
    window.visualViewport?.addEventListener('resize', again)
    return () => {
      removeEventListener('resize', again)
      window.visualViewport?.removeEventListener('resize', again)
      // Only while that question is the one up: another dialog may have replaced it (and left asking set).
      if (asking.current && dialogTitle() === ASK) cancelDialog()
    }
  }, [open])
  // What is drawn is kept (above) while the board is open; the time it was left starts the KEEP_MS wait.
  useEffect(() => {
    if (open && kept?.key === keepKey) kept.strokes = strokes
  }, [open, strokes])
  useEffect(() => {
    if (!open) return
    return () => {
      if (kept?.key === keepKey) kept.leftAt = Date.now()
    }
  }, [open, keepKey])
  // Closed by the person (or sent): nothing to bring back.
  const done = (then: () => void) => {
    kept = null
    then()
  }

  const paint = () => {
    cancelAnimationFrame(frame.current)
    frame.current = requestAnimationFrame(() => {
      const c = canvas.current
      const g = c?.getContext('2d')
      if (!c || !g) return
      const all = live.current ? [...strokesNow.current, live.current.stroke] : strokesNow.current
      drawStrokes(g, all, c.width, c.height)
    })
  }
  useEffect(paint, [strokes])
  // The canvas keeps as many pixels as it shows (times the screen's density, read when its size changes), drawn
  // again when its size changes.
  useEffect(() => {
    const c = canvas.current
    if (!open || !c) return
    const fit = () => {
      const dpr = Math.min(3, window.devicePixelRatio || 1)
      const w = Math.max(1, Math.round(c.clientWidth * dpr))
      const h = Math.max(1, Math.round(c.clientHeight * dpr))
      if (c.width !== w || c.height !== h) (c.width = w), (c.height = h)
      paint()
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(c)
    return () => (ro.disconnect(), cancelAnimationFrame(frame.current))
  }, [open, aspect])

  // Inside the border: the drawing area is the canvas's content box.
  const at = (e: { clientX: number; clientY: number }) => {
    const c = canvas.current!
    const r = c.getBoundingClientRect()
    const w = c.clientWidth || r.width
    const h = c.clientHeight || r.height
    return [(e.clientX - r.left - c.clientLeft) / w, (e.clientY - r.top - c.clientTop) / h, w] as const
  }
  const down = (e: React.PointerEvent<HTMLCanvasElement>) => {
    // One stroke at a time: a second finger (or a right click) does nothing.
    if (live.current || (e.pointerType === 'mouse' && e.button !== 0)) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    const stroke: Stroke = { color, size: erase ? ERASER : SIZES[SIZE_NAMES.indexOf(size)], erase, pts: [] }
    const [x, y, w] = at(e)
    addPoint(stroke, x, y, w)
    live.current = { id: e.pointerId, stroke }
    paint()
  }
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const l = live.current
    if (!l || l.id !== e.pointerId) return
    // A fast pen gives several points per frame; the browser hands them over together.
    const all = e.nativeEvent.getCoalescedEvents?.() ?? []
    for (const p of all.length ? all : [e.nativeEvent]) {
      const [x, y, w] = at(p)
      addPoint(l.stroke, x, y, w)
    }
    paint()
  }
  const up = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const l = live.current
    if (!l || l.id !== e.pointerId) return
    live.current = null
    setStrokes((s) => [...s, l.stroke])
  }

  const ink = hasInk(strokes)
  const close = async () => {
    if (ink) {
      asking.current = true
      const yes = await confirmDialog(ASK, { ok: '버리기', danger: true })
      asking.current = false
      if (!yes) return
    }
    done(onClose)
  }
  // then says whether the picture was taken (false keeps the board open as it is).
  const finish = (then: (img: { data: string; name: string }) => boolean) => {
    const img = toPicture(strokes, aspect)
    if (img && then(img)) kept = null
  }

  return (
    <Sheet
      open={open}
      onClose={() => void close()}
      title="그림 그리기"
      wide
      className="draw-sheet"
      footer={
        <div className="draw-foot">
          {withText ? <span className="muted grow">입력칸의 글도 함께 보내요</span> : <span className="grow" />}
          <Button disabled={!ink} onClick={() => finish(onAttach)}>
            첨부만
          </Button>
          <Button tone="primary" icon="send" disabled={!ink} onClick={() => finish(onSend)}>
            보내기
          </Button>
        </div>
      }
    >
      <div className="draw-tools" role="toolbar" aria-label="그림 도구">
        <div className="draw-colors" role="group" aria-label="색">
          {COLORS.map((c, i) => (
            <button key={c} type="button" aria-pressed={!erase && color === c} aria-label={COLOR_NAMES[i]} title={COLOR_NAMES[i]} className={`draw-color${!erase && color === c ? ' on' : ''}`} style={{ background: c }} onClick={() => (setColor(c), setErase(false))} />
          ))}
        </div>
        <Segmented label="굵기" value={size} options={SIZE_NAMES.map((n) => ({ value: n, label: n }))} onChange={(v) => (setSize(v), setErase(false))} />
        <Button size="sm" className={erase ? 'draw-erase on' : 'draw-erase'} aria-pressed={erase} onClick={() => setErase(!erase)}>
          지우개
        </Button>
        <span className="grow" />
        <IconButton icon="undo" label="되돌리기" disabled={!strokes.length} onClick={() => setStrokes((s) => s.slice(0, -1))} />
        <IconButton icon="trash" label="모두 지우기" disabled={!strokes.length} onClick={() => setStrokes([])} />
      </div>
      <canvas ref={canvas} className="draw-board" role="img" style={{ aspectRatio: String(aspect), width: tallest ? `min(100%, calc(min(${Math.round(tallest)}px, 62dvh) * ${aspect.toFixed(4)}))` : undefined }} aria-label="그림판" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up} />
    </Sheet>
  )
}
