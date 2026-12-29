import type { Side, Unit } from '../types'
import type { Camera } from './camera'
import { center } from './geometry.ts'
import type { LabelBox } from './strategicNames'
import { clamp, line, type Pen } from './ink.ts'

type Passage = { at: number; next: number; selected: boolean }

// 借道时部队仍占出发格。累计行军进度不能把它画到驻军身上，也不能挤掉驻军的点选范围。
export function marchPosition(unit: Unit, cols: number, friendly: ReadonlySet<number>) {
  const p = center(unit.at, cols)
  const next = unit.path?.[0]
  if (next == null || friendly.has(next)) return p
  const q = center(next, cols)
  return { x: p.x + (q.x - p.x) * unit.progress, y: p.y + (q.y - p.y) * unit.progress }
}

// 只读取已经画出的实际路径。终点没有出格方向，后续军令的途经点也没有确定路径。
export function friendlyPassages(routes: Unit[], known: Unit[], side: Side, selectedId: string | null) {
  const occupied = new Map(known.map((u) => [u.at, u.side]))
  const marks = new Map<number, Passage>()
  const selected = routes.find((u) => u.id === selectedId)
  for (const unit of selected ? [selected, ...routes.filter((u) => u !== selected)] : routes) {
    const path = unit.path
    if (unit.side !== side || !path || unit.routed || unit.stance === 'withdraw') continue
    let start = 0
    for (let i = 0; i < path.length; i++) {
      const owner = occupied.get(path[i])
      if (owner === side) continue
      // 只有连续友军后面还有落脚空格才画借道。目视敌军会截断本条路线。
      if (owner) break
      for (let j = start; j < i; j++) {
        const at = path[j]
        // 多路交汇只标一次，优先读出选中部队首次通过此格的方向。
        if (at !== unit.at && !marks.has(at)) marks.set(at, { at, next: path[j + 1], selected: unit === selected })
      }
      start = i + 1
    }
  }
  return [...marks.values()]
}

// 贴近驻军上缘排印双箭头，空间不足时让出文字和军标，借道标记也参与后续地名避让。
export function drawPassages(c: Pen, cam: Camera, marks: Passage[], avoid: LabelBox[], figures: boolean) {
  const step = cam.spacing
  const size = Math.min(step, figures ? 151 : 92)
  let labeled = false
  for (const { at, next, selected } of marks) {
    if (step < (selected ? 30 : 46)) continue
    const p = cam.cell(at)
    if (p.x < 0 || p.y < 0 || p.x > cam.width || p.y > cam.height) continue
    const q = cam.cell(next)
    const direction = Math.atan2(q.y - p.y, q.x - p.x)
    const showName = selected && !labeled && step >= 42
    const r = clamp(step * (selected ? 0.15 : 0.11), showName ? 8 : 5, selected ? 10 : 7)
    const dy = size * (figures ? 0.49 : 0.34) + r + 1
    const dx = size * 0.48 + r + 1
    const slots = [[0, -dy], [0, dy], [dx, 0], [-dx, 0]]
    const free = ({ x, y, w, h }: LabelBox) =>
      x - w / 2 >= 1 && y - h / 2 >= 1 && x + w / 2 < cam.width && y + h / 2 < cam.height &&
      !avoid.some((b) => Math.abs(b.x - x) * 2 < b.w + w && Math.abs(b.y - y) * 2 < b.h + h)
    const h = 2 * r + 2
    const box = (offset: number[], extra: number) => ({
      x: p.x + offset[0], y: p.y + offset[1], w: h + extra, h,
    })
    const caption = showName
      ? slots.slice(0, 2).map((v) => box(v, 26)).find(free)
      : undefined
    const label = caption ?? slots.map((v) => box(v, 0)).find(free)
    if (!label) continue
    avoid.push(label)
    c.save()
    c.setLineDash([])
    c.lineCap = c.lineJoin = 'round'
    c.translate(label.x, label.y)
    const tab = new Path2D()
    tab.roundRect(1 - label.w / 2, -r, label.w - 2, r * 2, r)
    c.fillStyle = selected ? '#103f39' : '#214942eb'
    c.fill(tab)
    line(c, tab, selected ? '#ffda84' : '#f6ebc9', 1.35)
    if (caption) {
      labeled = true
      c.fillStyle = '#fff2cd'
      c.font = 'bold 11px "Microsoft YaHei", sans-serif'
      c.textAlign = 'center'
      c.textBaseline = 'middle'
      c.fillText('借道', -r + 1, 0.5)
      c.translate(12, 0)
    }
    c.rotate(direction)
    const arrows = new Path2D()
    for (const x of [-0.52, 0.06]) {
      arrows.moveTo(x * r, -0.48 * r)
      arrows.lineTo((x + 0.46) * r, 0)
      arrows.lineTo(x * r, 0.48 * r)
    }
    line(c, arrows, selected ? '#ffdf81' : '#d9ffe4', Math.max(1.35, r * 0.23))
    c.restore()
  }
}
