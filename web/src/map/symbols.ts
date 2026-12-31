import type { Cell, Kind, State, Unit } from '../types'
import type { Camera } from './camera'
import { sheet } from './cartography'
import { nationBadge, nationMark } from './nationMark'
import { hex, RADIUS } from './geometry'
import { clamp, dot, line, TAU, type Pen, type Point } from './ink'

const INK = { blue: '#164a77', red: '#9c3023' }
const LIGHT = { blue: '#477faf', red: '#cf5840' }
const IVORY = '#fff1cb'
const GOLD = '#ffdb78'

function flag(c: Pen, x: number, y: number, r: number, side: Cell['owner']) {
  const banner = new Path2D()
  banner.moveTo(x - r * 0.75, y + r)
  banner.lineTo(x - r * 0.75, y - r)
  banner.bezierCurveTo(x - r * 0.25, y - r * 1.5, x + r * 0.25, y - r * 0.6, x + r, y - r)
  banner.lineTo(x + r, y + r * 0.24)
  banner.bezierCurveTo(x + r * 0.25, y + r * 0.72, x - r * 0.25, y - r * 0.25, x - r * 0.75, y + r * 0.24)
  line(c, banner, IVORY, 4)
  line(c, banner, '#4d361d', 1.4)
  c.fillStyle = side ? INK[side] : '#e2ab46'
  c.fill(banner)
  const star = new Path2D()
  for (let k = 0; k < 10; k++) {
    const a = (TAU * k) / 10 - Math.PI / 2
    const d = (k % 2 ? 0.23 : 0.56) * r
    star.lineTo(x + r * 0.1 + d * Math.cos(a), y - r * 0.37 + d * Math.sin(a))
  }
  star.closePath()
  c.fillStyle = side ? IVORY : '#564124'
  c.fill(star)
  dot(c, x - r * 0.75, y - r, 1.5, '#543d20')
}

export function placeName(
  c: Pen,
  camera: Camera,
  index: number,
  cell: Cell,
  avoid?: (Point & { w: number; h: number })[],
) {
  const { x, y } = camera.cell(index)
  const step = camera.spacing
  if (x < -step * 2 || x > camera.width + step * 2 || y < -step || y > camera.height + step) return
  if (step < 26) {
    if (cell.objective) flag(c, x, y - step * 0.42, clamp(step * 0.32, 4, 7), cell.owner)
    return
  }
  if (step < 34 && !cell.objective) return
  const size = Math.min(step * 0.4, clamp(step * 0.243, 12, cell.objective ? 18 : 15))
  const objective = !!cell.objective
  const name = cell.name ?? ''
  c.font = `${objective ? 800 : 700} ${size}px "Songti SC", "SimSun", "Noto Serif CJK SC", serif`
  c.textBaseline = 'middle'
  c.textAlign = 'left'
  const length = Math.min(c.measureText(name).width, step * 1.95)
  const span = length + (objective ? size * 1.24 : 0)
  let left = x - span / 2
  let baseline = y + step * 0.41
  if (avoid) {
    const w = span + 6,
      h = size * 1.44
    const dy = step * 0.436 + h / 2 + 2,
      dx = step * 0.41 + w / 2 + 2
    const candidates = [
      [0, step * 0.41],
      [0, dy],
      [0, -dy],
      [dx, 0],
      [-dx, 0],
      [-dx * 0.8, -dy * 0.78],
      [dx * 0.8, -dy * 0.78],
      [-dx * 0.74, dy],
      [dx * 0.74, dy],
      [-dx, dy * 0.48],
      [dx, dy * 0.48],
      [0, -dy * 1.39],
      [0, dy * 1.39],
    ]
    const point = candidates.find(([tx, ty]) => {
      const cx = x + tx,
        cy = y + ty
      if (cx - w / 2 < 2 || cy - h / 2 < 2 || cx + w / 2 > camera.width - 2 || cy + h / 2 > camera.height - 2)
        return false
      return !avoid.some((b) => Math.abs(cx - b.x) < (b.w + w) * 0.5 && Math.abs(cy - b.y) < (b.h + h) * 0.5)
    })
    if (!point) {
      if (objective) flag(c, x - step * 0.36, y - step * 0.32, clamp(size * 0.46, 5, 8), cell.owner)
      return
    }
    const [tx, ty] = point
    left += tx
    baseline = y + ty
    avoid.push({ x: x + tx, y: baseline, w, h })
    if (objective && (tx || Math.abs(ty) > step * 0.6)) {
      const d = Math.hypot(tx, ty)
      const offset = Math.min(d * 0.8, step * 0.36) / d
      const wire = new Path2D()
      wire.moveTo(x + tx * offset, y + ty * offset)
      wire.lineTo(x + tx, baseline)
      line(c, wire, '#fceac4c4', 2.8)
      line(c, wire, '#625132', 1)
    }
  }
  if (objective) flag(c, left + size * 0.53, baseline, size * 0.52, cell.owner)
  if (!name) return
  const textX = left + (objective ? size * 1.24 : 0)
  c.strokeStyle = '#fff0cfe8'
  c.lineWidth = size * 0.32
  c.strokeText(name, textX, baseline + size * 0.07, length)
  c.fillStyle = objective ? '#302217' : '#453624'
  c.fillText(name, textX, baseline + size * 0.07, length)
}

export function overviewNames(c: Pen, cam: Camera, cells: Cell[], units: Unit[]) {
  if (cam.spacing < 8 || cam.cols < 40) return
  const taken = units.map((u) => ({ ...cam.cell(u.at), w: 15, h: 12 }))
  const objectives = cells.flatMap((cell, i) =>
    cell.objective && cell.name ? [{ ...cam.cell(i), name: cell.name }] : [],
  )
  c.save()
  c.font = '700 12px "SimSun", "Noto Serif CJK SC", serif'
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  c.lineJoin = 'round'
  c.lineWidth = 3.5
  c.fillStyle = '#ffe9ba'
  c.strokeStyle = '#242a22e0'
  for (const p of objectives) taken.push({ x: p.x, y: p.y - 4, w: 12, h: 16 })
  for (const p of objectives) {
    const w = Math.min(c.measureText(p.name).width, 83) + 7
    // 全景标注避让公开据点和本阵营可见军标，雾中的敌军不参与排版。
    for (const [dx, dy] of [
      [0, 14],
      [0, -22],
      [w / 2 + 6, -6],
      [-w / 2 - 6, -6],
    ]) {
      const x = p.x + dx,
        y = p.y + dy
      if (x - w / 2 < 0 || x + w / 2 > cam.width || y < 9 || y > cam.height - 9) continue
      if (taken.some((r) => Math.abs(r.x - x) < (w + r.w) / 2 && Math.abs(r.y - y) < (15 + r.h) / 2)) continue
      taken.push({ x, y, w, h: 15 })
      c.strokeText(p.name, x, y, w - 7)
      c.fillText(p.name, x, y, w - 7)
      break
    }
  }
  c.restore()
}

export function overviewUnit(c: Pen, p: Point, unit: Unit, size: number) {
  const w = clamp(size * 0.82, 5, 19),
    h = w * 0.62
  const box = new Path2D()
  box.roundRect(p.x - w / 2, p.y - h / 2, w, h, 1.3)
  line(c, box, '#3d3022', 3)
  line(c, box, IVORY, 1.8)
  c.fillStyle = unit.side === 'blue' ? '#175e9d' : '#bf3825'
  c.fill(box)
  const mark = nationMark(unit)
  if (mark) {
    c.fillStyle = mark.fill
    c.fillRect(p.x - w * 0.44, p.y - h * 0.42, w * 0.34, h * 0.84)
  }
}

// 军标按三倍分辨率制版，缩放和移动时只改变精灵的位置和尺寸。
export function counter(unit: Unit, anonymous: boolean, dugIn: boolean) {
  const c = sheet(100 * 3, 72 * 3)
  c.scale(3, 3)
  c.translate(50, 36)
  const body = new Path2D()
  body.roundRect(-37, -24, 74, 48, 3)
  c.shadowColor = '#291d11a8'
  c.shadowOffsetX = 3
  c.shadowOffsetY = 7
  c.shadowBlur = 8
  c.fillStyle = '#332a21'
  c.fill(body)
  c.shadowColor = 'transparent'
  line(c, body, '#352d23', 2.4)
  const paint = c.createLinearGradient(0, -24, 0, 24)
  paint.addColorStop(0, LIGHT[unit.side])
  paint.addColorStop(0.78, INK[unit.side])
  paint.addColorStop(1, unit.side === 'blue' ? '#123252' : '#69281e')
  c.fillStyle = paint
  c.fill(body)
  line(c, body, '#f0dbac', 1.8)
  c.fillStyle = '#ffffff44'
  c.fillRect(-34, -22, 68, 1.25)
  insignia(c, unit.kind, anonymous ? 0 : -13)
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  c.font = 'bold 26px "Times New Roman", serif'
  c.fillStyle = '#fff9e1'
  if (!anonymous) {
    const number = unit.id.match(/\d+$/)?.[0] ?? unit.id
    c.fillText(number, 19, -3, 25)
  }
  c.fillStyle = '#241f19ba'
  c.fillRect(-31, 12, 62, 7)
  c.fillStyle = unit.hp > 60 ? '#e1ebaa' : unit.hp > 30 ? '#ffcc61' : '#ff7751'
  c.fillRect(-30, 13, anonymous ? 15 * Math.ceil(unit.hp / 25) : 0.6 * unit.hp, 5)
  c.fillStyle = '#3226187a'
  for (const x of [-15, 0, 15]) c.fillRect(x, 13, 1.2, 5)
  nationBadge(c, unit, 0, -25, 18)
  if (anonymous) return c.canvas
  if (unit.stance || unit.regroupUntil) {
    const glyph = unit.regroupUntil
      ? '整'
      : { dig: dugIn ? '守' : '筑', scout: '侦', barrage: '炮', withdraw: '撤' }[unit.stance!]
    dot(c, -34, -21, 15, IVORY)
    dot(c, -34, -21, 13, unit.stance === 'barrage' ? '#863619' : '#223c36')
    c.fillStyle = GOLD
    c.font = 'bold 19px "Microsoft YaHei", sans-serif'
    c.fillText(glyph, -34, -20)
  }
  if (unit.cutOff) {
    dot(c, -35, 19, 13, '#512a1f')
    dot(c, -35, 19, 11, '#ffbd54')
    c.fillStyle = '#532818'
    c.font = 'bold 23px Georgia, serif'
    c.fillText('!', -35, 21)
  }
  if (unit.fighting) {
    dot(c, 35, -22, 14, '#572e1a')
    dot(c, 35, -22, 13, IVORY)
    dot(c, 35, -22, 11, '#ba411c')
    const blades = new Path2D()
    for (const k of [-1, 1]) {
      blades.moveTo(35 - k * 6, -15)
      blades.lineTo(35 + k * 6, -29)
      blades.moveTo(35 - k * 6, -21)
      blades.lineTo(35 - k, -16)
    }
    line(c, blades, IVORY, 2.2)
  }
  return c.canvas
}

function insignia(c: Pen, kind: Kind, x: number) {
  const sign = new Path2D()
  sign.rect(x - 17, -15, 34, 22)
  if (kind !== 'artillery') {
    sign.moveTo(x - 17, 7)
    sign.lineTo(x + 17, -15)
  }
  if (kind === 'infantry') {
    sign.moveTo(x - 17, -15)
    sign.lineTo(x + 17, 7)
  }
  line(c, sign, '#20191066', 4)
  line(c, sign, '#fff9df', 2.45)
  if (kind === 'artillery') dot(c, x, -4, 6, IVORY)
}

export function lastContact(
  c: Pen,
  cam: Camera,
  contact: NonNullable<State['contacts']>[number],
  minute: number,
) {
  const p = cam.cell(contact.at)
  const age = minute - contact.minute
  const size = Math.min(cam.spacing, 90)
  c.save()
  if (size < 26) {
    dot(c, p.x, p.y, 6, '#424442')
    c.fillStyle = GOLD
    c.font = 'bold 11px Georgia, serif'
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.fillText('?', p.x, p.y + 0.5)
    c.restore()
    return
  }
  c.translate(p.x, p.y)
  c.scale(size / 84, size / 84)
  c.globalAlpha = 1 - age / 180
  const body = new Path2D()
  body.roundRect(-34, -20, 68, 36, 3)
  c.fillStyle = '#363d38ce'
  c.fill(body)
  c.setLineDash([6, 4])
  line(c, body, IVORY, 2.3)
  c.setLineDash([])
  c.translate(0, 2)
  insignia(c, contact.kind, -12)
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  c.font = 'bold 30px Georgia, serif'
  c.fillStyle = GOLD
  c.fillText('?', 19, -2)
  if (size > 34) {
    const time = contact.minute + 360
    const label = [Math.floor(time / 60) % 24, time % 60].map((n) => String(n).padStart(2, '0')).join(':')
    c.font = 'bold 19px "Times New Roman", serif'
    c.strokeStyle = '#353833'
    c.lineWidth = 5
    c.strokeText(label, 0, -31)
    c.fillStyle = IVORY
    c.fillText(label, 0, -31)
  }
  c.restore()
}

export function highlight(c: Pen, camera: Camera, at: number, selected: boolean, blocked = false) {
  const p = camera.cell(at)
  const path = new Path2D()
  hex(path, p.x, p.y, RADIUS * camera.scale * 0.965)
  c.fillStyle = blocked ? '#a4322444' : selected ? '#ffdb684c' : '#fff7d05a'
  c.fill(path)
  line(c, path, blocked ? INK.red : selected ? '#684618' : '#594424b8', selected ? 3.8 : 1.5)
  if (selected) line(c, path, GOLD, 2.1)
}

export function route(c: Pen, camera: Camera, start: Point, unit: Unit, selected: boolean) {
  const path = new Path2D()
  const color = INK[unit.side]
  const weight = clamp(camera.spacing / 18, 1.8, 4.5)
  path.moveTo(start.x, start.y)
  let prev = start
  let direction = 0
  for (const i of unit.path!) {
    const p = camera.cell(i)
    path.lineTo(p.x, p.y)
    direction = Math.atan2(p.y - prev.y, p.x - prev.x)
    prev = p
  }
  c.save()
  c.globalAlpha = selected ? 1 : 0.76
  line(c, path, '#ffefc9d9', weight + 2.2)
  c.setLineDash([weight * 3, weight * 1.6])
  line(c, path, color, weight)
  c.setLineDash([])
  c.translate(prev.x, prev.y)
  c.rotate(direction)
  const arrow = new Path2D()
  arrow.moveTo(weight * 1.7, 0)
  arrow.lineTo(-weight * 3, weight * 2.1)
  arrow.lineTo(-weight * 2, 0)
  arrow.lineTo(-weight * 3, -weight * 2.1)
  arrow.closePath()
  line(c, arrow, IVORY, 2.4)
  c.fillStyle = color
  c.fill(arrow)
  c.restore()
}

export function frame(c: Pen, p: Point, size: number) {
  const w = size * 0.49,
    h = size * 0.335
  const corners = new Path2D()
  for (const dx of [-1, 1]) {
    for (const dy of [-1, 1]) {
      corners.moveTo(p.x + dx * (w - size * 0.16), p.y + dy * h)
      corners.lineTo(p.x + dx * w, p.y + dy * h)
      corners.lineTo(p.x + dx * w, p.y + dy * (h - size * 0.14))
    }
  }
  line(c, corners, '#523821', 5)
  line(c, corners, GOLD, 3)
}
