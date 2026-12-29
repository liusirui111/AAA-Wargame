import { armyColor } from '../armyColors.ts'
import type { Army, FieldOrders, LineMode, State } from '../types'
import type { Camera } from './camera'
import { clamp, line, TAU, type Pen, type Point } from './ink.ts'
import { activePhase, drawPhase, phaseAnchor, phaseLabel, type PhaseLayout } from './phaseInk.ts'

const PAPER = '#fff0c9'
const GOLD = '#ffde85'
const DARK = '#342b20'
const DRAFT = '#9d691e'
const PLAN = '#ffc438'
const PLAN_EDGE = '#543614'

type Track = {
  cells: number[]
  mode: LineMode
  army?: Army
  support: boolean
}

type EdgeLanes = Map<number, Track[]>

function edgeKey(a: number, b: number, count: number) {
  return Math.min(a, b) * count + Math.max(a, b)
}

function sharedEdges(tracks: Track[], count: number): EdgeLanes {
  const edges: EdgeLanes = new Map()
  for (const track of tracks) {
    for (let i = 1; i < track.cells.length; i++) {
      const key = edgeKey(track.cells[i - 1], track.cells[i], count)
      const lanes = edges.get(key)
      if (lanes) lanes.push(track)
      else edges.set(key, [track])
    }
  }
  return edges
}

function centerLine(cam: Camera, track: Track, edges: EdgeLanes, count: number) {
  const points = track.cells.map((at) => cam.cell(at))
  const offsets: Point[] = points.map(() => ({ x: 0, y: 0 }))
  // 相同格边错开绘制，反向笔迹沿用相同的格边侧向。
  for (let i = 1; i < points.length; i++) {
    const a = track.cells[i - 1]
    const b = track.cells[i]
    const lanes = edges.get(edgeKey(a, b, count))
    if (!lanes || !track.army || lanes.length < 2) continue
    const rank = lanes.indexOf(track) - (lanes.length - 1) / 2
    const gap = Math.min(clamp(cam.spacing * 0.1, 1.6, 4.5), (cam.spacing * 0.48) / (lanes.length - 1))
    const scale = ((a < b ? 1 : -1) * rank * gap) / cam.spacing
    const dx = (points[i - 1].y - points[i].y) * scale
    const dy = (points[i].x - points[i - 1].x) * scale
    for (const j of [i - 1, i]) {
      const divisor = j === 0 || j === points.length - 1 ? 1 : 2
      offsets[j].x += dx / divisor
      offsets[j].y += dy / divisor
    }
  }
  return points.map((p, i) => ({ x: p.x + offsets[i].x, y: p.y + offsets[i].y }))
}

function within(cam: Camera, p: Point, margin: number) {
  return p.x >= -margin && p.x <= cam.width + margin && p.y >= -margin && p.y <= cam.height + margin
}

function mid(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}

function middle(points: Point[]): Point {
  const p = Math.floor(points.length / 2)
  return points.length % 2 ? points[p] : mid(points[p - 1], points[p])
}

function centroid(ids: string[], positions: Map<string, Point>): Point | undefined {
  let x = 0
  let y = 0
  let count = 0
  for (const id of ids) {
    const p = positions.get(id)
    if (!p) continue
    x += p.x
    y += p.y
    count++
  }
  return count ? { x: x / count, y: y / count } : undefined
}

function brush(points: Point[]) {
  const path = new Path2D()
  const [first] = points
  path.moveTo(first.x, first.y)
  for (let i = 1; i < points.length - 1; i++) {
    const bend = points[i]
    const next = mid(bend, points[i + 1])
    path.quadraticCurveTo(bend.x, bend.y, next.x, next.y)
  }
  const last = points[points.length - 1]
  path.lineTo(last.x, last.y)
  return path
}

function hatches(c: Pen, points: Point[], spacing: number, color: string, width: number) {
  if (spacing < 11) return
  const marks = new Path2D()
  const length = clamp(spacing * 0.13, 3, 10)
  for (let i = 1; i < points.length; i++) {
    const start = points[i - 1]
    const end = points[i]
    const lengthOfEdge = Math.hypot(end.x - start.x, end.y - start.y)
    const dx = ((start.y - end.y) * length) / lengthOfEdge
    const dy = ((end.x - start.x) * length) / lengthOfEdge
    const p = mid(start, end)
    marks.moveTo(p.x - dx * 0.65, p.y - dy * 0.65)
    marks.lineTo(p.x + dx, p.y + dy)
  }
  line(c, marks, PAPER, width + 1.5)
  line(c, marks, color, width)
}

function rally(c: Pen, p: Point, spacing: number, color: string, width: number) {
  const radius = clamp(spacing * 0.25, 4.5, 18)
  const mark = new Path2D()
  mark.arc(p.x, p.y, radius, 0, TAU)
  mark.moveTo(p.x - radius * 0.37, p.y)
  mark.lineTo(p.x + radius * 0.37, p.y)
  mark.moveTo(p.x, p.y - radius * 0.37)
  mark.lineTo(p.x, p.y + radius * 0.37)
  line(c, mark, PAPER, width + 2.5)
  line(c, mark, color, width)
}

function attackArrow(
  c: Pen,
  a: Point,
  b: Point,
  spacing: number,
  color: string,
  weight: number,
  muted: boolean,
) {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const distance = Math.hypot(dx, dy)
  const head = clamp(spacing * 0.29, 5, 17)
  if (distance < head * 1.15) return
  const ux = dx / distance
  const uy = dy / distance
  const length = Math.min(distance, clamp(spacing * 2.55, 22, 156))
  const tail = { x: b.x - ux * length, y: b.y - uy * length }
  const bend = {
    x: b.x - ux * length * 0.58 - uy * length * 0.12,
    y: b.y - uy * length * 0.58 + ux * length * 0.12,
  }
  const shaft = new Path2D()
  shaft.moveTo(tail.x, tail.y)
  shaft.quadraticCurveTo(bend.x, bend.y, b.x, b.y)
  if (muted) c.setLineDash([4, 5])
  line(c, shaft, PAPER, weight + 2.5)
  line(c, shaft, color, weight)
  c.setLineDash([])

  const tangent = Math.hypot(b.x - bend.x, b.y - bend.y)
  const tx = (b.x - bend.x) / tangent
  const ty = (b.y - bend.y) / tangent
  const arrow = new Path2D()
  arrow.moveTo(b.x + tx * weight, b.y + ty * weight)
  arrow.lineTo(b.x - head * (tx + ty * 0.57), b.y - head * (ty - tx * 0.57))
  arrow.lineTo(b.x - head * tx * 0.68, b.y - head * ty * 0.68)
  arrow.lineTo(b.x - head * (tx - ty * 0.57), b.y - head * (ty + tx * 0.57))
  arrow.closePath()
  line(c, arrow, PAPER, 2)
  c.fillStyle = color
  c.fill(arrow)
}

function badge(c: Pen, p: Point, r: number, value: number, color: string, showNumber: boolean) {
  const mark = new Path2D()
  mark.roundRect(p.x - r, p.y - r * 0.76, r * 2, r * 1.52, 2)
  c.fillStyle = color
  c.fill(mark)
  line(c, mark, DARK, 2.6)
  line(c, mark, PAPER, 1.25)
  if (showNumber) {
    c.fillStyle = '#fff7dc'
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.font = `bold ${Math.max(9, Math.round(r * 1.35))}px Georgia, serif`
    c.fillText(String(value), p.x, p.y + 0.5)
  }
}

function unitInk(
  c: Pen,
  cam: Camera,
  armies: Army[],
  selected: string[],
  positions: Map<string, Point>,
  figures: boolean,
) {
  const membership = new Map<string, Army>()
  for (const army of armies) for (const id of army.members) membership.set(id, army)
  const picked = new Set(selected)
  const overview = cam.spacing < 26
  const size = Math.min(cam.spacing, figures ? 151 : 92)
  const markWidth = overview ? clamp(size * 0.82, 5, 19) : size * 0.89
  for (const [id, p] of positions) {
    const army = membership.get(id)
    if (!within(cam, p, size) || (!army && !picked.has(id))) continue
    if (picked.has(id)) {
      const ring = new Path2D()
      ring.ellipse(p.x, p.y, markWidth * (figures ? 0.52 : 0.72) + 2, markWidth * 0.5 + 2, 0, 0, TAU)
      c.fillStyle = '#ffdc8440'
      c.fill(ring)
      line(c, ring, DARK, 3.4)
      line(c, ring, GOLD, 1.65)
    }
    if (army && !figures) {
      const r = overview ? 3 : clamp(size * 0.14, 5, 8)
      badge(
        c,
        { x: p.x + markWidth * 0.42, y: p.y + markWidth * 0.43 + r * 0.48 },
        r,
        army.id,
        armyColor(army.id),
        !overview,
      )
    }
  }
}

// 近景下编制章位于底座左侧，在兵模绘制后盖印，避开番号与双状态条。
export function miniatureBadge(c: Pen, p: Point, size: number, id: number) {
  const r = clamp(size * 0.096, 5.6, 8.5)
  const x = clamp(size * 0.38, 17, 32)
  const room = size * 0.5 - x
  const point =
    room > r * 2.25
      ? { x: p.x - x - r - 2, y: p.y + size * 0.247 + 8 }
      : { x: p.x - x + r * 0.5, y: p.y + size * 0.247 - r * 0.84 }
  badge(c, point, r, id, armyColor(id), true)
}

// 预案沿真实部署格逐段描画，空出目标格的中心，防止阵线横穿桥梁或城镇图标。
function proposedFront(c: Pen, cam: Camera, proposal: NonNullable<FieldOrders['proposal']>, radius: number) {
  const { line: cells, target, mode } = proposal
  const width = clamp(cam.spacing * 0.065, 1.5, 3.6)
  const front = new Path2D()
  const marks = new Path2D()
  const points = cells.map((at) => cam.cell(at))
  const r = clamp(cam.spacing * 0.09, 1.8, 5.5)
  for (let i = 0; i < points.length; i++) {
    const p = points[i]
    if (i > 0) {
      const a = points[i - 1]
      const gap = Math.min(0.48, radius / cam.spacing)
      const start = cells[i - 1] === target ? gap : 0
      const end = cells[i] === target ? 1 - gap : 1
      front.moveTo(a.x + (p.x - a.x) * start, a.y + (p.y - a.y) * start)
      front.lineTo(a.x + (p.x - a.x) * end, a.y + (p.y - a.y) * end)
    }
    if (cells[i] === target || !within(cam, p, r)) continue
    if (cam.spacing < 16 && i !== 0 && i !== points.length - 1) continue
    if (mode === 'defend') {
      marks.roundRect(p.x - r, p.y - r, r * 2, r * 2, 1)
    } else {
      marks.moveTo(p.x, p.y - r)
      marks.lineTo(p.x + r, p.y)
      marks.lineTo(p.x, p.y + r)
      marks.lineTo(p.x - r, p.y)
      marks.closePath()
    }
  }
  c.setLineDash([width * 1.8, width * 2.1])
  line(c, front, PLAN_EDGE, width + 2)
  line(c, front, PLAN, width)
  c.setLineDash([])
  line(c, marks, PLAN_EDGE, 2.7)
  c.fillStyle = PLAN
  c.fill(marks)
}

function objectiveRing(c: Pen, p: Point, radius: number, spacing: number) {
  const band = new Path2D()
  const ticks = new Path2D()
  const width = clamp(spacing * 0.06, 1.5, 3.3)
  // 近景地名排在格心下方，全景旗帜在上方，外环朝标注方向留缺口。
  const gap = spacing < 26 ? -Math.PI / 2 : Math.PI / 2
  const sweep = TAU / 8
  for (let i = 1; i < 8; i++) {
    const a = gap + i * sweep
    const start = a - sweep * 0.39
    band.moveTo(p.x + Math.cos(start) * radius, p.y + Math.sin(start) * radius)
    band.arc(p.x, p.y, radius, start, a + sweep * 0.39)
    if (spacing < 26 || i % 2) continue
    ticks.moveTo(p.x + Math.cos(a) * radius * 0.78, p.y + Math.sin(a) * radius * 0.78)
    ticks.lineTo(p.x + Math.cos(a) * radius * 1.22, p.y + Math.sin(a) * radius * 1.22)
  }
  line(c, band, '#ffdc654d', width * 3.5)
  line(c, band, PLAN_EDGE, width + 2.6)
  line(c, band, PLAN, width)
  line(c, ticks, PLAN_EDGE, 3.6)
  line(c, ticks, PAPER, 1.5)
}

function proposedApproach(
  c: Pen,
  cam: Camera,
  source: Point,
  goal: Point,
  radius: number,
  mode: LineMode,
  labelled: boolean,
  reserved?: Point[],
) {
  const dx = goal.x - source.x,
    dy = goal.y - source.y
  const length = Math.hypot(dx, dy)
  const spacing = cam.spacing
  if (length <= radius + 5) return
  const ux = dx / length,
    uy = dy / length
  const middlePoint = mid(source, goal)
  const bend = Math.min(length * 0.29, Math.max(44, spacing * 2.8), cam.height * 0.36)
  // 默认向上弯，避免平移时箭身突然翻转。贴边时优先选能留在画面里的弧线。
  const preferred = ux < 0 ? 1 : -1
  const middleOfArc = {
    x: middlePoint.x - uy * preferred * bend * 0.5,
    y: middlePoint.y + ux * preferred * bend * 0.5,
  }
  const crowded = reserved?.some((p) => Math.hypot(p.x - middleOfArc.x, p.y - middleOfArc.y) < spacing * 0.48)
  const side = within(cam, middleOfArc, -8) && !crowded ? preferred : -preferred
  const control = {
    x: middlePoint.x - uy * side * bend,
    y: middlePoint.y + ux * side * bend,
  }
  const tangent = Math.hypot(goal.x - control.x, goal.y - control.y)
  const tx = (goal.x - control.x) / tangent,
    ty = (goal.y - control.y) / tangent
  const width = clamp(spacing * 0.16, 3.4, 9)
  const labelGap = labelled && spacing >= 26 && ty < -0.24 ? Math.min(spacing * 0.87, radius + 26) : 0
  const gap = Math.max(labelGap, radius + width)
  const size = Math.min(clamp(spacing * 0.46, 9, 32), (length - gap) * 0.6)
  if (size < 5) return
  const tip = { x: goal.x - tx * gap, y: goal.y - ty * gap }
  const path = new Path2D()
  path.moveTo(source.x, source.y)
  path.quadraticCurveTo(control.x, control.y, tip.x - tx * size * 0.82, tip.y - ty * size * 0.82)
  c.setLineDash([3 * width, 2.15 * width])
  line(c, path, PLAN_EDGE, width + 3)
  line(c, path, PLAN, width)
  line(c, path, '#ffe99d', width * 0.32)
  c.setLineDash([])
  const head = new Path2D()
  const detail = new Path2D()
  if (mode === 'attack') {
    head.moveTo(tip.x, tip.y)
    head.lineTo(tip.x - size * (tx + ty * 0.62), tip.y - size * (ty - tx * 0.62))
    head.lineTo(tip.x - tx * size * 0.67, tip.y - ty * size * 0.67)
    head.lineTo(tip.x - size * (tx - ty * 0.62), tip.y - size * (ty + tx * 0.62))
    detail.moveTo(tip.x - tx * size * 0.18, tip.y - ty * size * 0.18)
    detail.lineTo(tip.x - tx * size * 0.64, tip.y - ty * size * 0.64)
  } else {
    const x = tip.x - tx * size * 0.58,
      y = tip.y - ty * size * 0.58
    const r = size * 0.59
    head.moveTo(x, y - r)
    head.lineTo(x + r * 0.84, y - r * 0.69)
    head.quadraticCurveTo(x + r * 0.92, y + r * 0.47, x, y + r)
    head.quadraticCurveTo(x - r * 0.92, y + r * 0.47, x - r * 0.84, y - r * 0.69)
    detail.moveTo(x - r * 0.42, y + r * 0.04)
    detail.lineTo(x, y - r * 0.34)
    detail.lineTo(x + r * 0.42, y + r * 0.04)
  }
  head.closePath()
  line(c, head, PLAN_EDGE, 4)
  c.fillStyle = PLAN
  c.fill(head)
  line(c, head, '#ffedaa', 1)
  if (size >= 12) line(c, detail, mode === 'defend' ? PLAN_EDGE : PAPER, size * 0.1)
  reserved?.push(tip, mid(middlePoint, control))
}

function drawProposal(
  c: Pen,
  cam: Camera,
  s: State,
  field: FieldOrders,
  positions: Map<string, Point>,
  appendFrom: Point | undefined,
  reserved?: Point[],
) {
  const proposal = field.proposal!
  const { target, mode, armyId } = proposal
  const valid = (i: number) => Number.isInteger(i) && i >= 0 && i < s.cells.length
  if (!valid(target) || !proposal.line.every(valid)) return
  const army = s.armies?.find((a) => a.id === armyId)
  if (field.activeId != null && field.activeId !== armyId) return
  // 场景传入的坐标只含己方军标。未成军时沿用当前框选，不读取敌情、目标占用或预计战果。
  const source =
    (proposal.append ? appendFrom : undefined) ?? centroid(army?.members ?? field.selected, positions)
  if (!source) return
  const goal = cam.cell(target)
  const radius = clamp(cam.spacing * 0.39, 6, 46)
  c.save()
  c.globalAlpha = 1
  proposedFront(c, cam, proposal, radius)
  const cell = s.cells[target]
  proposedApproach(c, cam, source, goal, radius, mode, !!(cell?.name || cell?.objective), reserved)
  if (within(cam, goal, radius * 1.4)) objectiveRing(c, goal, radius, cam.spacing)
  c.restore()
  return goal
}

// 河面用朱红叉标出不可驻守的格心。桥章靠上沿，格心留给桥面与军标。
// 只读公开地形，草稿仍保留所有原始格号，部署由引擎判定。
function draftCrossings(
  c: Pen,
  cam: Camera,
  cells: State['cells'],
  draft: number[],
  units: Point[],
  layout?: PhaseLayout,
) {
  const size = cam.spacing
  const r = clamp(size * 0.14, 2.2, 10)
  const rim = clamp(r * 0.19, 0.8, 1.6)
  for (const at of draft) {
    const terrain = cells[at]?.terrain
    if (terrain !== 'river' && terrain !== 'bridge') continue
    const bridge = terrain === 'bridge'
    const p = cam.cell(at)
    if (!within(cam, p, size * 0.6)) continue
    const x = p.x
    // 选中圈在兵模下方，但高于草稿。桥上有己方部队时把桥章托到圈外。
    const occupied = bridge && units.some((q) => Math.hypot(x - q.x, p.y - q.y) < size * 0.4)
    const lift = bridge ? size * (occupied ? 0.64 : 0.41) : 0
    const y = p.y - lift < r && p.y >= 0 ? p.y + lift : p.y - lift
    const plate = new Path2D()
    const mark = new Path2D()
    if (bridge) {
      plate.roundRect(x - r * 1.2, y - r * 0.8, r * 2.4, r * 1.6, r * 0.28)
      mark.moveTo(x - r * 0.8, y - r * 0.22)
      mark.lineTo(x + r * 0.8, y - r * 0.22)
      if (r >= 4) {
        for (const dx of [-0.58, 0.58]) {
          mark.moveTo(x + r * dx, y + r * 0.36)
          mark.lineTo(x + r * dx, y - r * 0.38)
        }
      }
    } else {
      plate.arc(x, y, r, 0, TAU)
      const arm = r * 0.46
      mark.moveTo(x - arm, y - arm)
      mark.lineTo(x + arm, y + arm)
      mark.moveTo(x - arm, y + arm)
      mark.lineTo(x + arm, y - arm)
    }
    c.fillStyle = bridge ? '#12584c' : '#a52e23'
    c.fill(plate)
    line(c, plate, PAPER, rim)
    line(c, mark, bridge ? GOLD : PAPER, Math.max(1.1, r * 0.28))
    layout?.labels.push({ x, y, w: r * 2.4, h: r * 2 })
  }
}

export function drawArmyInk(
  c: Pen,
  cam: Camera,
  s: State,
  field: FieldOrders,
  draft: number[],
  positions: Map<string, Point>,
  figures = false,
): void {
  const armies = s.armies ?? []
  const previewPlan = field.proposal && !field.drawing && !draft.length
  if (!armies.length && !field.selected.length && !previewPlan && (!field.drawing || !draft.length)) return
  const active = armies.find((army) => army.id === field.activeId)
  const queued = active?.queue?.slice(0, 3) ?? []
  const appending = !!active && !!field.appending
  const appendProposal = !!active && previewPlan && !!field.proposal?.append
  const nextPhase = queued.length + 2
  const drawing = draft.length && (!appending || nextPhase <= 4) ? field.drawing : null
  const riverOnly = drawing && draft.every((at) => s.cells[at]?.terrain === 'river')
  const layout: PhaseLayout | undefined =
    queued.length || appending || appendProposal
      ? { cam, cells: s.cells, units: [...positions.values()], labels: [], arrows: [] }
      : undefined
  const phaseLabels: { goal: Point; phase: number; mode: LineMode; color: string; opacity: number }[] = []
  const tracks: Track[] = []
  for (const army of [...armies].sort((a, b) => a.id - b.id)) {
    const attack = army.mode === 'attack'
    if (army.front?.length) tracks.push({ cells: army.front, mode: 'defend', army, support: attack })
    if (army.offensive?.length) tracks.push({ cells: army.offensive, mode: 'attack', army, support: false })
  }
  const edges = sharedEdges(tracks, s.cells.length)
  tracks.sort((a, b) => Number(a.army === active) - Number(b.army === active))
  if (!appending && drawing && !riverOnly)
    tracks.push({ cells: draft, mode: drawing, support: false })

  const spacing = cam.spacing
  const labels: Point[] = []
  c.save()
  c.lineJoin = 'round'
  c.lineCap = 'round'
  c.setLineDash([])
  let previous: Point | undefined
  if (active && layout) {
    const current = activePhase(active)
    previous = current?.length ? phaseAnchor(cam, current) : centroid(active.members, positions)
    const color = armyColor(active.id)
    const opacity = active.paused ? 0.49 : 0.74
    for (const [index, stage] of queued.entries()) {
      const phase = index + 2
      previous = drawPhase(c, layout, stage, phase, previous, color, opacity)
      phaseLabels.push({ goal: previous, phase, mode: stage.mode, color, opacity: active.paused ? 0.74 : 0.93 })
    }
    if (appending && drawing && !riverOnly) {
      const goal = drawPhase(c, layout, { mode: drawing, line: draft }, nextPhase, previous, DRAFT, 0.9)
      phaseLabels.push({ goal, phase: nextPhase, mode: drawing, color: GOLD, opacity: 1 })
    }
  }
  for (const track of tracks) {
    const { army, mode, support } = track
    const preview = !army
    const selected = !!army && army === active
    const paused = !!army?.paused
    const color = army ? armyColor(army.id) : DRAFT
    const points = centerLine(cam, track, edges, s.cells.length)
    if (!points.some((p) => within(cam, p, Math.max(32, spacing * 2)))) continue
    const weight = clamp(spacing * 0.11, 1.6, 4.6) * (selected || preview ? 1.18 : support ? 0.72 : 0.9)
    c.globalAlpha = preview ? 1 : paused ? (selected ? 0.62 : 0.43) : selected ? 1 : support ? 0.56 : 0.83

    if (points.length === 1) {
      rally(c, points[0], spacing, color, weight)
    } else {
      const path = brush(points)
      if (paused || preview) c.setLineDash(preview ? [6, 4] : [3, 5])
      line(c, path, selected ? GOLD : PAPER, weight + (selected ? 3.6 : 2.6))
      if (mode === 'attack' && !preview && !paused) c.setLineDash([weight * 2.5, weight * 1.4])
      line(c, path, color, weight)
      c.setLineDash([])
      if (mode === 'defend' && !paused && !support) hatches(c, points, spacing, color, weight * 0.62)
    }

    if (mode === 'attack') {
      const formation = army ?? active
      const target = middle(points)
      const front = formation?.front?.length ? middle(formation.front.map((at) => cam.cell(at))) : null
      const source =
        front && Math.hypot(front.x - target.x, front.y - target.y) > spacing * 0.35
          ? front
          : centroid(formation?.members ?? field.selected, positions)
      if (source) {
        attackArrow(c, source, target, spacing, color, weight * 1.08, paused || preview)
        layout?.arrows.push(target)
      }
    }
  }

  if (previewPlan && (!appendProposal || nextPhase <= 4)) {
    const goal = drawProposal(
      c,
      cam,
      s,
      field,
      positions,
      appendProposal ? previous : undefined,
      layout?.arrows,
    )
    if (appendProposal && goal) {
      phaseLabels.push({ goal, phase: nextPhase, mode: field.proposal!.mode, color: PLAN, opacity: 1 })
    }
  }
  if (drawing) {
    c.globalAlpha = 1
    draftCrossings(c, cam, s.cells, draft, [...positions.values()], layout)
  }
  // 先放当前集团军的编号，邻近笔迹只保留线型和颜色。
  for (let i = tracks.length - 1; i >= 0; i--) {
    const { army, cells, support } = tracks[i]
    if (!army || support) continue
    const p = middle(cells.map((at) => cam.cell(at)))
    const label = { x: p.x, y: p.y - clamp(spacing * 0.22, 11, 19) }
    if (!within(cam, label, 0) || labels.some((q) => Math.hypot(q.x - label.x, q.y - label.y) < 24)) continue
    labels.push(label)
    layout?.labels.push({ ...label, w: 18, h: 14 })
    c.globalAlpha = army.paused ? 0.68 : 0.97
    badge(c, label, army === active ? 8 : 6.5, army.id, armyColor(army.id), true)
  }
  if (layout) {
    for (const badge of phaseLabels) {
      phaseLabel(c, layout, badge.goal, badge.phase, badge.mode, badge.color, badge.opacity)
    }
  }
  c.globalAlpha = 1
  unitInk(c, cam, armies, field.selected, positions, figures)
  c.restore()
}
