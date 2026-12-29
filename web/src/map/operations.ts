import type { Side, State, Unit, Terrain } from '../types'
import type { Camera } from './camera'
import { neighbors } from './geometry.ts'
import { TAU, dot, clamp, line, type Pen, type Point } from './ink.ts'
import { drawSupplyTrack, type SupplyEstimate } from './supplyInk.ts'

// 只能根据地形、公开据点与当前目视标记推算一条可选线，不假定雾中有无敌军。
export function supplyTrace(s: State, u: Unit) {
  return estimateSupply(s, u).route
}

export function estimateSupply(s: State, u: Unit): SupplyEstimate {
  const back = new Int32Array(s.cells.length).fill(-1)
  const pressure = new Uint8Array(s.cells.length)
  const guards = new Set<number>([u.at])
  const pinched: number[] = []
  for (const v of s.units) {
    if (v.side === u.side) guards.add(v.at)
    else if (s.visible?.[v.at]) {
      back[v.at] = -2
      for (const at of neighbors(v.at, s.width, s.height)) {
        if (at >= 0) pressure[at]++
      }
    }
  }
  // 先标出敌军占格，再判断空格夹击。驻军与己方据点只能保通夹击格，不能跨越河面。
  for (let at = 0; at < pressure.length; at++) {
    if (pressure[at] < 2 || guards.has(at) || back[at] === -2) continue
    const cell = s.cells[at]
    if (cell.terrain === 'river' || cell.owner === u.side) continue
    back[at] = -2
    if (s.visible?.[at]) pinched.push(at)
  }
  // 实际断供不反查断点，只保留与所选部队无关的目视夹击提示。
  if (u.cutOff) return { route: [], pinched }
  const queue = [u.at]
  back[u.at] = u.at
  for (let n = 0; n < queue.length; n++) {
    const at = queue[n]
    const cell = s.cells[at]
    if (cell.objective && cell.owner === u.side) {
      const route = [at]
      while (route[route.length - 1] !== u.at) route.push(back[route[route.length - 1]])
      return { route, pinched }
    }
    for (const next of neighbors(at, s.width, s.height)) {
      if (next < 0 || back[next] !== -1 || s.cells[next].terrain === 'river') continue
      back[next] = at
      queue.push(next)
    }
  }
  return { route: [], pinched }
}

export const frontage: Record<Terrain, number> = {
  river: 0,
  bridge: 1,
  town: 2,
  trench: 2,
  forest: 2,
  hill: 2,
  plain: 3,
}
export function priorityMark(c: Pen, cam: Camera, at: number) {
  const p = cam.cell(at),
    r = clamp(cam.spacing * 0.44, 7, 68)
  c.save()
  c.translate(p.x, p.y)
  const sight = new Path2D()
  for (let i = 0; i < 4; i++) {
    const angle = ((i + 0.5) * TAU) / 4
    const dx = Math.cos(angle),
      dy = Math.sin(angle)
    sight.moveTo(r * Math.cos(angle - 0.34), r * Math.sin(angle - 0.34))
    sight.arc(0, 0, r, angle - 0.34, angle + 0.34)
    sight.moveTo(r * dx * 0.82, r * dy * 0.82)
    sight.lineTo(r * dx * 1.14, r * dy * 1.14)
  }
  line(c, sight, '#2d160d', 5.5)
  line(c, sight, '#ffb381', 3.8)
  line(c, sight, '#c33211', 2)
  c.restore()
}
export function operationalInk(
  c: Pen,
  cam: Camera,
  s: State,
  units: Unit[],
  side: Side,
  positions: Map<string, Point>,
  overlay: 'supply' | 'frontage',
  selected: Unit | null,
  figures: boolean,
  cached?: SupplyEstimate,
) {
  c.save()
  c.lineCap = 'round'
  c.lineJoin = 'round'
  const step = cam.spacing
  let supply: SupplyEstimate | undefined
  if (overlay === 'supply') {
    if (selected?.side === side) {
      supply = cached ?? estimateSupply(s, selected)
      drawSupplyTrack(c, cam, supply)
    }
    for (const u of units) {
      const p = positions.get(u.id)
      if (!p || u.side !== side) continue
      const color = u.cutOff ? '#ff6750' : u.supply < 30 ? '#ffbf49' : '#89edb5'
      const r = clamp(step * 0.475, 6, 76)
      const circle = new Path2D()
      circle.arc(p.x, p.y, r, 0, TAU)
      line(c, circle, '#192c22cf', 5.5)
      line(c, circle, color, 3)
      if (step < 34 || figures) continue
      const tab = new Path2D(),
        x = p.x + r * 0.6,
        y = p.y - r * 0.78
      tab.roundRect(x - 14, y - 8, 28, 16, 4)
      c.fillStyle = '#10271f'
      c.fill(tab)
      line(c, tab, color, 1)
      c.fillStyle = color
      c.textAlign = 'center'
      c.textBaseline = 'middle'
      c.font = 'bold 11px "Microsoft YaHei",sans-serif'
      c.fillText(u.cutOff ? '断供' : String(u.supply), x, y + 0.5)
    }
  } else {
    // 只突出狭窄的地形与己方能射击的目标。敌方计划不参与绘图。
    if (step >= 32)
      s.cells.forEach((v, at) => {
        const width = frontage[v.terrain]
        if (width === 0 || width === 3 || !s.visible?.[at]) return
        const p = cam.cell(at)
        if (p.x < -step || p.y < -step || p.x > cam.width + step || p.y > cam.height + step) return
        const r = clamp(step * 0.066, 2.5, 5)
        for (let i = 0; i < width; i++) {
          const x = p.x + (i - (width - 1) / 2) * 2.4 * r,
            y = p.y - step * 0.41
          dot(c, x, y, r + 1.5, '#473320')
          dot(c, x, y, r, width === 1 ? '#ff8355' : '#ffdd7e')
        }
      })
    for (const fire of s.battles ?? []) {
      const start = positions.get(fire.unitId)
      if (!start || !s.visible?.[fire.at]) continue
      const end = cam.cell(fire.at)
      const theta = Math.atan2(end.y - start.y, end.x - start.x)
      const length = Math.hypot(end.y - start.y, end.x - start.x)
      c.save()
      c.translate(start.x, start.y)
      c.rotate(theta)
      const arc = new Path2D()
      arc.moveTo(0, 0)
      arc.quadraticCurveTo(length * 0.5, -step * 0.42, length, 0)
      line(c, arc, '#3b201bda', 5)
      if (fire.supporting) c.setLineDash([3, 5])
      const color = fire.flank ? '#ffde72' : fire.combined ? '#96edf2' : '#ff895a'
      line(c, arc, color, 2.6)
      c.setLineDash([])
      c.translate(length * 0.5, -step * 0.21)
      const head = new Path2D()
      const r = clamp(step * 0.12, 3, 9)
      head.moveTo(-r, -r * 0.7)
      head.lineTo(r * 0.6, 0)
      head.lineTo(-r, r * 0.7)
      head.closePath()
      line(c, head, '#392218', 2.2)
      c.fillStyle = color
      c.fill(head)
      c.restore()
    }
  }
  c.restore()
  return supply
}

export function drawStops(c: Pen, cam: Camera, u: Unit) {
  if (!u.path?.length || !u.waypoints?.length) return
  const dots = [u.path[u.path.length - 1], ...u.waypoints].map((at) => cam.cell(at))
  const p = new Path2D()
  for (const v of dots) p.lineTo(v.x, v.y)
  c.save()
  c.setLineDash([5, 5])
  line(c, p, '#30261c', 4)
  line(c, p, '#ffcf64', 2)
  c.setLineDash([])
  c.font = 'bold 12px Georgia, serif'
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  dots.forEach((at, i) => {
    dot(c, at.x, at.y, 10.5, '#332d20')
    dot(c, at.x, at.y, 9, i ? '#f4d38e' : '#fff9d8')
    c.fillStyle = '#332d20'
    c.fillText(String(i + 1), at.x, at.y + 0.4)
  })
  c.restore()
}
