// 그림판 (REQ-F-936): the strokes of a drawing, kept apart from any canvas so a window that changes size (or the
// picture that is sent) draws them again at its own size. Points are fractions of the board (0..1 across and down)
// and a pen's size is a fraction of the board's width, so the same drawing comes out the same at any size.

export interface Stroke {
  color: string
  /** Pen width as a fraction of the board's width. */
  size: number
  /** The eraser paints the paper's colour back. */
  erase: boolean
  /** x0, y0, x1, y1, … as fractions of the board. */
  pts: number[]
}

export const PAPER = '#ffffff'
export const COLORS = ['#1f1f1f', '#e5484d', '#3b82f6', '#22a06b', '#f59e0b'] as const
/** 가늘게 · 보통 · 굵게, as fractions of the board's width. */
export const SIZES = [0.004, 0.009, 0.018] as const
/** The eraser is wider than the widest pen. */
export const ERASER = 0.04
/** The sent picture's longer side: what Claude reads at full detail (lib/image.ts uses the same). */
export const OUT_MAX = 1568
/** The board is never flatter or taller than this (width / height). */
export const ASPECT_MIN = 0.6
export const ASPECT_MAX = 1.8

/** The board's shape for the room it has, kept while it is open so the strokes never stretch. */
export const boardAspect = (w: number, h: number) => {
  const a = w > 0 && h > 0 ? w / h : 4 / 3
  return Math.min(ASPECT_MAX, Math.max(ASPECT_MIN, a))
}

/** The sent picture's size in pixels for a board of this shape. */
export const outSize = (aspect: number) => (aspect >= 1 ? { w: OUT_MAX, h: Math.round(OUT_MAX / aspect) } : { w: Math.round(OUT_MAX * aspect), h: OUT_MAX })

/** Adds a point unless it is closer than about half a pixel to the last one (a held finger sends many). */
export const addPoint = (s: Stroke, x: number, y: number, w: number) => {
  const n = s.pts.length
  const cx = Math.min(1, Math.max(0, x))
  const cy = Math.min(1, Math.max(0, y))
  if (n >= 2 && Math.hypot((cx - s.pts[n - 2]) * w, (cy - s.pts[n - 1]) * w) < 0.5) return false
  s.pts.push(cx, cy)
  return true
}

/** What drawStrokes needs of a 2D context (a test passes a recorder). */
export interface Pen {
  fillStyle: string | CanvasGradient | CanvasPattern
  strokeStyle: string | CanvasGradient | CanvasPattern
  lineWidth: number
  lineCap: CanvasLineCap
  lineJoin: CanvasLineJoin
  fillRect(x: number, y: number, w: number, h: number): void
  beginPath(): void
  moveTo(x: number, y: number): void
  lineTo(x: number, y: number): void
  quadraticCurveTo(cx: number, cy: number, x: number, y: number): void
  arc(x: number, y: number, r: number, a0: number, a1: number): void
  fill(): void
  stroke(): void
}

/** One stroke at a board of w × h: a dot for a tap, else a line smoothed through the midpoints. */
export const drawStroke = (g: Pen, s: Stroke, w: number, h: number) => {
  const p = s.pts
  if (p.length < 2) return
  const color = s.erase ? PAPER : s.color
  const width = Math.max(1, s.size * w)
  if (p.length === 2) {
    g.fillStyle = color
    g.beginPath()
    g.arc(p[0] * w, p[1] * h, width / 2, 0, Math.PI * 2)
    g.fill()
    return
  }
  g.strokeStyle = color
  g.lineWidth = width
  g.lineCap = 'round'
  g.lineJoin = 'round'
  g.beginPath()
  g.moveTo(p[0] * w, p[1] * h)
  for (let i = 2; i < p.length - 2; i += 2) {
    const mx = ((p[i] + p[i + 2]) / 2) * w
    const my = ((p[i + 1] + p[i + 3]) / 2) * h
    g.quadraticCurveTo(p[i] * w, p[i + 1] * h, mx, my)
  }
  g.lineTo(p[p.length - 2] * w, p[p.length - 1] * h)
  g.stroke()
}

/** The whole drawing on white paper. */
export const drawStrokes = (g: Pen, strokes: readonly Stroke[], w: number, h: number) => {
  g.fillStyle = PAPER
  g.fillRect(0, 0, w, h)
  for (const s of strokes) drawStroke(g, s, w, h)
}

/** True when something is on the paper (the eraser alone draws nothing). */
export const hasInk = (strokes: readonly Stroke[]) => strokes.some((s) => !s.erase && s.pts.length >= 2)
