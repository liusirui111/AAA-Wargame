import type { Cell, FieldOrders, LineMode, Side } from '../types'
import type { Camera } from './camera'
import { neighbors } from './geometry.ts'
import { distance } from './observation.ts'
import type { Pen, Point } from './ink'

export type SelectionBox = { start: Point; end: Point; shift: boolean }

export interface FieldInput {
  orders: () => FieldOrders | undefined
  friendlyAt: (point: Point) => string | undefined
  boxed: (bounds: SelectionBox) => string[]
  preview: (bounds: SelectionBox | null, draft: number[], quick?: LineMode, append?: boolean) => void
}

export const lineLimit = 96

// 两倍横坐标让奇数行的半格偏移也能用整数比较，格边等距时取较小的格号。
function column(i: number, cols: number) {
  return 2 * (i % cols) + (Math.floor(i / cols) & 1)
}

// 快速拖动时沿直线补齐漏采的六角格。每步缩短一格距离，优先贴近起终点连线。
export function extendLine(line: number[], to: number, cols: number, rows: number) {
  const at = line.indexOf(to)
  if (at >= 0) {
    line.length = at + 1
    return
  }
  if (!line.length) {
    line.push(to)
    return
  }
  const start = line[line.length - 1]
  const x = column(start, cols), y = Math.floor(start / cols)
  const dx = column(to, cols) - x, dy = Math.floor(to / cols) - y
  let current = start
  while (current !== to) {
    const remaining = distance(current, to, cols)
    let next = -1, nearest = Infinity
    for (const cell of neighbors(current, cols, rows)) {
      if (cell < 0 || distance(cell, to, cols) !== remaining - 1) continue
      const deviation = Math.abs((column(cell, cols) - x) * dy - (Math.floor(cell / cols) - y) * dx)
      if (deviation < nearest || (deviation === nearest && cell < next)) {
        nearest = deviation
        next = cell
      }
    }
    // 回划、交叉时撤销旧线尾部，确保同一格只出现一次。
    const previous = line.indexOf(next)
    if (previous >= 0) line.length = previous + 1
    else if (line.length < lineLimit) line.push(next)
    else break
    current = next
  }
}

function inside({ start, end }: SelectionBox, point: Point) {
  return point.x >= Math.min(start.x, end.x) && point.x <= Math.max(start.x, end.x)
    && point.y >= Math.min(start.y, end.y) && point.y <= Math.max(start.y, end.y)
}

export function boxedUnits(box: SelectionBox, side: Side, markers: Iterable<{ unit: { id: string; side: Side }; sprite: Point }>) {
  const ids: string[] = []
  for (const { unit, sprite } of markers) {
    if (unit.side === side && inside(box, sprite)) ids.push(unit.id)
  }
  return ids
}

export function drawSelectionBox(c: Pen, box: SelectionBox, count: number, width: number, height: number) {
  const { start, end, shift } = box
  const x = Math.min(start.x, end.x), y = Math.min(start.y, end.y)
  const w = Math.abs(start.x - end.x), h = Math.abs(start.y - end.y)
  c.save()
  c.fillStyle = shift ? '#f9ce5836' : '#3e94783d'
  c.fillRect(x, y, w, h)
  c.strokeStyle = '#18372fda'
  c.lineWidth = 3
  c.strokeRect(x, y, w, h)
  c.strokeStyle = shift ? '#ffda77' : '#fff5c7'
  c.lineWidth = 1.5
  if (shift) c.setLineDash([6, 4])
  c.strokeRect(x, y, w, h)
  c.restore()
  label(c, end, shift ? `增减 ${count} 支` : `框选 ${count} 支`, width, height, shift)
}

export function drawLineHint(c: Pen, cam: Camera, cells: Cell[], mode: LineMode, draft: number[]) {
  if (!draft.length) return
  const riverOnly = draft.every(at => cells[at].terrain === 'river')
  const full = draft.length === lineLimit
  const action = mode === 'defend' ? '防线' : '进攻线'
  const message = riverOnly ? '请延伸至陆地或桥梁' : full ? '已达 96 格上限'
    : draft.length === 1 ? '单点集结' : `${action} · ${draft.length} 格`
  const p = cam.cell(draft[draft.length - 1])
  label(c, { x: p.x, y: p.y + Math.min(cam.spacing * .35, 26) }, message, cam.width, cam.height, full || riverOnly)
}

function label(c: Pen, end: Point, text: string, width: number, height: number, accent: boolean) {
  c.save()
  c.font = 'bold 12px "Microsoft YaHei", sans-serif'
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  const labelWidth = Math.ceil(c.measureText(text).width) + 18
  const left = Math.max(2, Math.min(width - labelWidth - 2, end.x + 10))
  const top = Math.max(2, Math.min(height - 25, end.y + 10))
  c.fillStyle = '#19362ff2'
  c.fillRect(left, top, labelWidth, 23)
  c.fillStyle = accent ? '#ffda77' : '#fff5d8'
  c.fillText(text, left + labelWidth / 2, top + 12)
  c.restore()
}
