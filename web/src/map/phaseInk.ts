import type { Army, ArmyStage, Cell, LineMode } from '../types'
import type { Camera } from './camera'
import { clamp, line, type Pen, type Point } from './ink.ts'

type LabelBox = { x: number; y: number; w: number; h: number }
export type PhaseLayout = {
  cam: Camera
  cells: Cell[]
  units: Point[]
  labels: LabelBox[]
  arrows: Point[]
}

const PAPER = '#f7e7c3'
const DARK = '#2c3328'
const NUMERALS = ['Ⅱ', 'Ⅲ', 'Ⅳ']

function mean(a: Point, b: Point): Point {
  return mix(a, b, 0.5)
}

function mix(a: Point, b: Point, t: number): Point {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
}

function distance(a: Point, b: Point) {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

export function phaseAnchor(cam: Camera, cells: number[]): Point {
  const i = Math.floor(cells.length / 2)
  const right = cam.cell(cells[i])
  return cells.length % 2 ? right : mean(cam.cell(cells[i - 1]), right)
}

export function activePhase(army: Army) {
  return army.mode === 'attack' && army.offensive?.length ? army.offensive : army.front
}

function pointOnScreen(cam: Camera, p: Point, margin: number) {
  return p.x >= -margin && p.x <= cam.width + margin && p.y >= -margin && p.y <= cam.height + margin
}

function publicMark(cell: Cell | undefined | null) {
  return !!(cell?.name || cell?.objective)
}

function phaseBrush(
  c: Pen,
  layout: PhaseLayout,
  stage: ArmyStage,
  phase: number,
  color: string,
  weight: number,
) {
  const { cam, units } = layout
  const { line: cells, mode } = stage
  const spacing = cam.spacing
  const paths = new Path2D()
  const lane = (phase === 3 ? 1 : -1) * clamp(spacing * (phase === 4 ? 0.27 : 0.16), 3, phase === 4 ? 19 : 12)
  const points = cells.map((at) => {
    const p = cam.cell(at)
    const pinned = publicMark(layout.cells[at]) || units.some((q) => distance(p, q) < spacing * 0.37)
    return { p, at, pinned }
  })
  for (let i = 1; i < cells.length; i++) {
    const from = points[i - 1],
      to = points[i]
    const a = from.p,
      b = to.p
    if (!pointOnScreen(cam, a, spacing) && !pointOnScreen(cam, b, spacing)) continue
    const side = from.at < to.at ? lane : -lane
    const shift = { x: (-(b.y - a.y) * side) / spacing, y: ((b.x - a.x) * side) / spacing }
    const gap = 0.28
    const start = mix(a, b, from.pinned ? gap : 0)
    const end = mix(a, b, to.pinned ? 1 - gap : 1)
    const bend = mean(start, end)
    paths.moveTo(start.x + shift.x, start.y + shift.y)
    paths.quadraticCurveTo(bend.x + shift.x * 1.22, bend.y + shift.y * 1.22, end.x + shift.x, end.y + shift.y)
  }
  if (cells.length === 1) {
    const { p } = points[0]
    const r = clamp(spacing * 0.49, 5, 57)
    // 格心留给军标，旗标和地名所在的一侧也留白。
    const angle = spacing < 26 ? Math.PI / 2 : -Math.PI / 2
    paths.arc(p.x, p.y, r, angle - 1.03, angle + 1.03)
  }
  c.setLineDash([weight * (mode === 'defend' ? 1.8 : 3.4), weight * 2])
  line(c, paths, PAPER, weight + 1.25)
  line(c, paths, color, weight)
  c.setLineDash([])
}

function phaseArrow(
  c: Pen,
  layout: PhaseLayout,
  source: Point,
  goal: Point,
  period: number,
  color: string,
  weight: number,
) {
  const { cam } = layout
  const span = distance(source, goal)
  if (span < cam.spacing * 0.5) return
  const ux = (goal.x - source.x) / span,
    uy = (goal.y - source.y) / span
  const startGap = Math.min(span * 0.12, cam.spacing * 0.24)
  const goalGap = Math.min(span * 0.52, clamp(cam.spacing * 0.62, 7, 64))
  const start = { x: source.x + ux * startGap, y: source.y + uy * startGap }
  const tip = { x: goal.x - ux * goalGap, y: goal.y - uy * goalGap }
  if (!pointOnScreen(cam, tip, cam.spacing) && !pointOnScreen(cam, start, cam.spacing)) return
  const bend = Math.min(span * 0.28, cam.spacing * 0.85, 84)
  const middle = mean(start, tip)
  const side = period === 3 ? -1 : 1
  const curve = (sign: number) => ({ x: middle.x - uy * sign * bend, y: middle.y + ux * sign * bend })
  const preferred = curve(side)
  const control =
    pointOnScreen(cam, preferred, -4) && !layout.arrows.some((p) => distance(preferred, p) < cam.spacing * 0.35)
      ? preferred
      : curve(-side)
  const tangent = distance(control, tip)
  if (tangent < 1) return
  const tx = (tip.x - control.x) / tangent,
    ty = (tip.y - control.y) / tangent
  const size = Math.min(clamp(cam.spacing * 0.22, 4.5, 16), distance(start, tip) * 0.55)
  const base = { x: tip.x - tx * size, y: tip.y - ty * size }
  const path = new Path2D()
  path.moveTo(start.x, start.y)
  path.quadraticCurveTo(control.x, control.y, tip.x - tx * size * 0.55, tip.y - ty * size * 0.55)
  c.setLineDash([weight * 3.8, weight * 2.15])
  line(c, path, PAPER, weight + 1.3)
  line(c, path, color, weight)
  c.setLineDash([])
  const head = new Path2D()
  head.moveTo(tip.x, tip.y)
  head.lineTo(base.x - ty * size * 0.53, base.y + tx * size * 0.53)
  head.lineTo(tip.x - tx * size * 0.55, tip.y - ty * size * 0.55)
  head.lineTo(base.x + ty * size * 0.53, base.y - tx * size * 0.53)
  head.closePath()
  c.fillStyle = color
  c.fill(head)
  line(c, head, PAPER, 1.15)
  layout.arrows.push(tip, control)
}

export function phaseLabel(
  c: Pen,
  layout: PhaseLayout,
  goal: Point,
  phase: number,
  mode: LineMode,
  color: string,
  opacity: number,
) {
  const { cam, units, labels, arrows } = layout
  const numeral = NUMERALS[phase - 2]
  if (!numeral) return
  const spacing = cam.spacing
  const w = spacing < 20 ? 22 : 36
  const h = spacing < 20 ? 14 : 18
  const gap = spacing < 20 ? 12 : clamp(spacing * 0.54, 18, 58)
  // 先找格心上方或两侧的空白，避免与编制血条、进攻箭头或相邻阶段贴在一起。
  const side = phase === 3 ? -1 : 1
  const candidates = [
    [0, -1],
    [side, -0.42],
    [-side, -0.42],
    [side * 1.5, -0.67],
    [-side * 1.5, -0.67],
  ]
  for (const [dx, dy] of candidates) {
    const p = { x: goal.x + dx * (gap + w * 0.3), y: goal.y + dy * (gap + h * 0.35) }
    if (!pointOnScreen(cam, p, -w * 0.5 - 2)) continue
    if (labels.some((q) => Math.abs(q.x - p.x) < (q.w + w) / 2 + 4 && Math.abs(q.y - p.y) < (q.h + h) / 2 + 3))
      continue
    if (arrows.some((q) => Math.abs(q.x - p.x) < w / 2 + 8 && Math.abs(q.y - p.y) < h / 2 + 7)) continue
    if (
      units.some(
        (q) => Math.abs(q.x - p.x) < w / 2 + spacing * 0.43 && Math.abs(q.y - p.y) < h / 2 + spacing * 0.38,
      )
    )
      continue
    const nearby = cam.hit(p)
    if (nearby !== null && publicMark(layout.cells[nearby]) && distance(cam.cell(nearby), p) < spacing * 0.47)
      continue
    labels.push({ ...p, w, h })
    const capsule = new Path2D()
    capsule.roundRect(p.x - w / 2, p.y - h / 2, w, h, 2.5)
    c.save()
    c.globalAlpha = opacity
    c.fillStyle = DARK
    c.fill(capsule)
    line(c, capsule, color, 1.2)
    c.font = `600 ${spacing < 20 ? 10 : 11}px "Microsoft YaHei", sans-serif`
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.fillStyle = PAPER
    c.fillText(spacing < 20 ? numeral : `${numeral} ${mode === 'attack' ? '攻' : '守'}`, p.x, p.y + 0.5)
    c.restore()
    break
  }
}

export function drawPhase(
  c: Pen,
  layout: PhaseLayout,
  stage: ArmyStage,
  phase: number,
  source: Point | undefined,
  color: string,
  opacity: number,
): Point {
  const goal = phaseAnchor(layout.cam, stage.line)
  const weight = clamp(layout.cam.spacing * 0.055, 1.35, 3.2)
  c.save()
  c.globalAlpha = opacity
  phaseBrush(c, layout, stage, phase, color, weight)
  if (source) phaseArrow(c, layout, source, goal, phase, color, weight)
  c.restore()
  return goal
}
