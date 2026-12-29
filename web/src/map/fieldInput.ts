import type { Army, Cell, FieldOrders, LineMode, Side } from '../types'
import type { Camera } from './camera'
import { neighbors } from './geometry.ts'
import { distance } from './observation.ts'
import type { Pen, Point } from './ink'

export type SelectionBox = { start: Point; end: Point; shift: boolean }

export interface FieldInput {
  orders: () => FieldOrders | undefined
  focusAt?: (point: Point) => number | null
  friendlyAt: (point: Point) => string | undefined
  boxed: (bounds: SelectionBox) => string[]
  preview: (bounds: SelectionBox | null, draft: number[], quick?: LineMode, append?: boolean) => void
}

export const lineLimit = 96

// 预览和松手都用同一个拾取边界，画布外不作为有效端点。
export function lineTarget(cam: Camera, p: Point) {
  return p.x < 0 || p.y < 0 || p.x > cam.width || p.y > cam.height ? null : cam.hit(p)
}

// 补线会在第 96 格停下。只有指针也落在线尾，满长图线才可提交。
export function beyondLineLimit(line: number[], target: number | null) {
  return line.length === lineLimit && line.at(-1) !== target
}

// 图线可连续跨河，水面只计入总长度。按公开地形统计驻守格，不预判占位或可达性。
export function lineCoverage(cells: Cell[], line: number[]) {
  let holdable = 0
  for (const at of line) {
    const cell = cells[at]
    if (!cell.sea && cell.terrain !== 'river') holdable++
  }
  return { total: line.length, holdable }
}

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

type LinePlan = Pick<Army, 'queue' | 'manual'>

// 只列出当前军已有的后续段和手操部队，临时框选不推算其他集团军的损失。
function lineImpact(army: LinePlan | undefined, append: boolean) {
  const queued = army?.queue?.length ?? 0
  const manual = army?.manual?.length ?? 0
  if (!queued && !manual) return ''
  const parts: string[] = []
  if (queued) parts.push((append ? '保留' : '清空') + `后续 ${queued} 段`)
  if (manual) parts.push((append ? '保留' : '取消') + ` ${manual} 支手操`)
  return (append ? '追加' : '重画') + '将' + parts.join(' · ')
}

export function drawLineHint(
  c: Pen, cam: Camera, cells: Cell[], mode: LineMode, draft: number[], append = false, pointer?: Point | null,
  army?: LinePlan,
) {
  if (!draft.length) return
  const { total, holdable } = lineCoverage(cells, draft)
  const full = total === lineLimit
  const action = (append ? '追加' : '') + (mode === 'defend' ? '防线' : '进攻线')
  const single = total === 1 && holdable ? ' · 单点集结' : ''
  const message = `${action} · 共 ${total} 格 · 可驻守 ${holdable} 格${single}`
  const last = draft[total - 1]
  // 补线达到上限就停止，指针仍可移动。松开时只会提交到实际线尾。
  // 超过线尾继续拖动时不提交截断的草稿，回拖到原线后才允许松手提交。
  const beyond = full && pointer && beyondLineLimit(draft, lineTarget(cam, pointer))
  const warning = !holdable
    ? full ? '全水域已达上限，请回拖后补入陆地或桥梁' : '全水域不可提交，请延伸至陆地或桥梁'
    : beyond ? '超出上限，松开不提交 · 请回拖至线尾'
    : append && army?.queue?.length === 3 ? '后续已满 3 段，无法追加' : ''
  const impact = warning ? '' : lineImpact(army, append)
  const note = warning || impact || (full ? '已达上限 · 回拖可缩短' : '')
  const title = full && impact ? message + ' · 已达上限' : message
  const p = beyond ? pointer : cam.cell(last)
  const color = impact ? (append ? '#b8edcc' : '#ffd09d') : '#fff5d8'
  label(c, p, title, cam.width, cam.height, full || !!warning, note, Math.min(cam.spacing * .4, 28), color)
}

function label(
  c: Pen, end: Point, text: string, width: number, height: number, accent: boolean,
  note = '', offset = 0, noteColor = '#fff5d8',
) {
  c.save()
  c.font = 'bold 12px "Microsoft YaHei", sans-serif'
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  const longest = Math.max(c.measureText(text).width, note ? c.measureText(note).width : 0)
  const labelWidth = Math.min(width - 4, Math.ceil(longest) + 18)
  const labelHeight = note ? 40 : 23
  const left = Math.max(2, Math.min(width - labelWidth - 2, end.x + 10))
  const below = end.y + offset + 10
  const y = offset && below + labelHeight > height - 2 ? end.y - offset - 10 - labelHeight : below
  const top = Math.max(2, Math.min(height - labelHeight - 2, y))
  c.fillStyle = '#19362ff2'
  c.fillRect(left, top, labelWidth, labelHeight)
  c.fillStyle = accent ? '#ffda77' : '#fff5d8'
  c.fillText(text, left + labelWidth / 2, top + 12, labelWidth - 18)
  if (note) {
    c.fillStyle = noteColor
    c.fillText(note, left + labelWidth / 2, top + 29, labelWidth - 18)
  }
  c.restore()
}
