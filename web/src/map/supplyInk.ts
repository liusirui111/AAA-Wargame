import type { State, Unit } from '../types'
import type { Camera } from './camera'
import { hex } from './geometry.ts'
import { clamp, line, type Pen, type Point } from './ink.ts'
import type { LabelBox } from './strategicNames'

export type SupplyEstimate = { route: number[]; pinched: number[] }

const dark = '#10382e'
const mint = '#acffd3'

// 从补给据点向部队绘制箭头。估算线落在真实占用格上，不跟随行军中的兵模穿过格界。
export function drawSupplyTrack(c: Pen, cam: Camera, { route, pinched }: SupplyEstimate) {
  const step = cam.spacing
  const width = clamp(step * 0.069, 1.6, 4)
  c.save()
  c.setLineDash([])
  if (step >= 28 && pinched.length) {
    const crosses = new Path2D()
    const d = clamp(step * 0.098, 3.2, 7)
    for (const at of pinched) {
      const { x, y } = cam.cell(at)
      if (x < -d || x > cam.width + d || y < -d || y > cam.height + d) continue
      crosses.moveTo(x - d, y - d)
      crosses.lineTo(x + d, y + d)
      crosses.moveTo(x - d, y + d)
      crosses.lineTo(x + d, y - d)
    }
    line(c, crosses, '#5b231af5', 4.5)
    line(c, crosses, '#ff9571', 2)
  }
  if (route.length) {
    const source = cam.cell(route[0])
    const path = new Path2D()
    const heads = new Path2D()
    path.moveTo(source.x, source.y)
    let prev = source
    for (let i = 1; i < route.length; i++) {
      const p = cam.cell(route[i])
      path.lineTo(p.x, p.y)
      if (step >= 24) {
        const x = (prev.x + p.x) / 2, y = (prev.y + p.y) / 2
        const scale = clamp(step * 0.1, 3.2, 8) / step
        const dx = (p.x - prev.x) * scale, dy = (p.y - prev.y) * scale
        heads.moveTo(x - dx - dy, y - dy + dx)
        heads.lineTo(x + dx * 0.4, y + dy * 0.4)
        heads.lineTo(x - dx + dy, y - dy - dx)
      }
      prev = p
    }
    line(c, path, '#143e32e0', width + 2.8)
    c.setLineDash([width * 2, width * 1.6])
    line(c, path, mint, width)
    c.setLineDash([])
    line(c, heads, dark, width + 2)
    line(c, heads, mint, width)
    const depot = new Path2D()
    hex(depot, source.x, source.y, clamp(step * 0.54, 6, 90))
    c.fillStyle = '#48cc922d'
    c.fill(depot)
    line(c, depot, dark, width + 2.6)
    line(c, depot, mint, width)
  }
  c.restore()
}

// 部队可能离源头很远，读数跟随所选军标；断供只显示已确认的状态，不标出假想截断点。
export function supplyCaption(s: State, u: Unit, { route }: SupplyEstimate) {
  if (u.cutOff) return '断供 · 剩余补给 ' + u.supply
  if (!route.length) return '暂未找到补给线'
  if (route.length === 1) return '驻守补给据点'
  const source = s.cells[route[0]].name || '己方据点'
  return '估算 · ' + source + ' · ' + (route.length - 1) + ' 格'
}

export function drawSupplyCaption(
  c: Pen, cam: Camera, p: Point, text: string, cutOff: boolean, avoid: LabelBox[], size: number,
) {
  if (p.x < 0 || p.x > cam.width || p.y < 0 || p.y > cam.height) return
  c.save()
  c.font = 'bold 12px "Microsoft YaHei", sans-serif'
  const w = Math.min(176, Math.ceil(c.measureText(text).width) + 18), h = 22
  const dy = size * 0.55 + 16, dx = size * 0.54 + w / 2 + 6
  for (const [ox, oy] of [[0, -dy], [0, dy], [dx, 0], [-dx, 0]]) {
    const x = clamp(p.x + ox, w / 2 + 2, cam.width - w / 2 - 2)
    const y = p.y + oy
    if (y < h / 2 + 2 || y > cam.height - h / 2 - 2) continue
    if (avoid.some((b) => Math.abs(b.x - x) * 2 < w + b.w && Math.abs(b.y - y) * 2 < h + b.h)) continue
    const tab = new Path2D()
    tab.roundRect(x - w / 2, y - h / 2, w, h, 5)
    c.fillStyle = cutOff ? '#65271bf7' : '#0f3229f7'
    c.fill(tab)
    line(c, tab, cutOff ? '#ff9478' : mint, 1.4)
    c.fillStyle = cutOff ? '#ffe7c9' : '#d3ffe6'
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.fillText(text, x, y + 0.5, w - 14)
    avoid.push({ x, y, w, h })
    break
  }
  c.restore()
}
