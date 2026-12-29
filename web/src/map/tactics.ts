import type { MapProps, State, Unit } from '../types'
import type { Camera } from './camera'
import { hex, neighbors, RADIUS } from './geometry'
import { clamp, dot, line, seeded, TAU, wash, type Pen } from './ink'
import { distance, observedBy, targetAllowed } from './observation'

// 只描外沿，共享边不重复着墨，范围内保留纸面原有的地形与格网。
function region(c: Pen, camera: Camera, inside: (i: number) => boolean, color: string, tint: string, dashed = false) {
  const { cols, rows } = camera
  const radius = RADIUS * camera.scale
  const area = new Path2D(), border = new Path2D()
  const included = Array.from({ length: cols * rows }, (_, i) => inside(i))
  included.forEach((includedHere, i) => {
    if (!includedHere) return
    const p = camera.cell(i)
    hex(area, p.x, p.y, radius)
    neighbors(i, cols, rows).forEach((j, k) => {
      if (included[j]) return
      const a = (k - .5) * Math.PI / 3
      const b = a + Math.PI / 3
      border.moveTo(p.x + radius * Math.cos(a), p.y + radius * Math.sin(a))
      border.lineTo(p.x + radius * Math.cos(b), p.y + radius * Math.sin(b))
    })
  })
  c.save()
  c.fillStyle = tint
  c.fill(area)
  if (dashed) c.setLineDash([5, 4])
  line(c, border, '#f9eac395', 3.4)
  line(c, border, color, 1.7)
  c.restore()
}

export function ranges(c: Pen, cam: Camera, s: State, unit: Unit, units: Unit[], mode: MapProps['aimMode']) {
  if (mode === 'withdraw' || mode === 'barrage') {
    const artillery = mode === 'barrage'
    region(c, cam, at => targetAllowed(mode, unit, s, units, at),
      artillery ? '#9c4122' : '#236057', artillery ? '#f491362e' : '#71bba444')
    return
  }
  region(c, cam, i => observedBy(unit, s, i), '#21605c', '#4085680c', true)
  const reach = unit.kind === 'artillery' ? 3 : 1
  region(c, cam, i => distance(i, unit.at, s.width) <= reach, '#984425c9', '#b1572412')
}

function reticle(c: Pen, camera: Camera, index: number, color: string) {
  const { x, y } = camera.cell(index)
  const r = Math.min(camera.spacing * .43, 48)
  const cross = new Path2D()
  cross.arc(x, y, r, 0, TAU)
  for (let k = 0; k < 4; k++) {
    const dx = Math.cos(k * TAU / 4) * r, dy = Math.sin(k * TAU / 4) * r
    cross.moveTo(x + dx * .64, y + dy * .64)
    cross.lineTo(x + dx * 1.27, y + dy * 1.27)
  }
  line(c, cross, '#fff3c8', 4)
  line(c, cross, color, 2)
  dot(c, x, y, 2, color)
}

export function aim(c: Pen, cam: Camera, at: number, barrage: boolean) {
  if (barrage) {
    const blast = neighbors(at, cam.cols, cam.rows)
    region(c, cam, i => i === at || blast.includes(i), '#93281c', '#c239203d', true)
  }
  reticle(c, cam, at, barrage ? '#9a2f1c' : '#1a5b4d')
}

// 只描本席收到的格序。预览内外两笔都留空隙，不沿用实令的连续底线和终点箭头。
export function drawMarchPreview(c: Pen, cam: Camera, from: number, path: readonly number[]) {
  const track = new Path2D()
  const start = cam.cell(from)
  track.moveTo(start.x, start.y)
  let previous = from
  for (const at of path) {
    if (!Number.isInteger(at) || at < 0 || at >= cam.cols * cam.rows || distance(previous, at, cam.cols) !== 1) return
    const p = cam.cell(at)
    track.lineTo(p.x, p.y)
    previous = at
  }
  const width = clamp(cam.spacing / 22, 1.6, 3.2)
  c.save()
  c.lineCap = 'butt'
  c.lineJoin = 'round'
  c.setLineDash([width * 3, width * 2])
  line(c, track, '#103f43', width + 2)
  line(c, track, '#79f1d7', width)
  c.restore()
}

export function pending(c: Pen, cam: Camera, unit: Unit, state: State, units: Unit[]) {
  if (!unit.stance) return
  const salvo = unit.stance === 'barrage'
  const at = salvo ? unit.aim! : unit.at
  const p = cam.cell(at)
  if (salvo) {
    const start = cam.cell(unit.at)
    const track = new Path2D()
    track.moveTo(start.x, start.y)
    track.quadraticCurveTo((start.x + p.x) / 2, (start.y + p.y) / 2 - cam.spacing, p.x, p.y)
    c.save()
    c.setLineDash([3, 5])
    line(c, track, '#ffedc4', 4)
    line(c, track, '#96351c', 2)
    c.restore()
    aim(c, cam, at, true)
  }
  const remaining = (unit.until ?? 0) - state.minute
  if (remaining <= 0 || cam.spacing < 31) return
  const r = clamp(cam.spacing * .22, 9, 14)
  // 优先留出据点和地名的位置。候选位置只与公开标注及已知军标避让。
  const step = cam.spacing
  const gap = Math.min(step, 96) * .52
  const slots = [[0, -gap], [0, gap], [gap * 1.84, 0], [-gap * 1.84, 0]]
  const nearby = neighbors(at, cam.cols, cam.rows).filter(i => i !== -1).concat(at)
  const offset = slots.find(([dx, dy]) => {
    if (p.y + dy < r || p.y + dy > cam.height - r || p.x + dx < 2 * r || p.x + dx > cam.width - 2 * r) return false
    return nearby.every(i => {
      const cell = state.cells[i], q = cam.cell(i)
      if (Math.abs(q.x - p.x - dx) > 1.45 * step) return true
      if ((cell.name || cell.objective) && Math.abs(q.y + step * .41 - p.y - dy) < .19 * step + r) return false
      return Math.abs(q.x - p.x - dx) > .44 * step + r * 2 || Math.abs(q.y - p.y - dy) > .29 * step + r ||
        !units.some(u => u.at === i)
    })
  })
  if (!offset) return
  const x = p.x + offset[0], y = p.y + offset[1]
  c.save()
  const tag = new Path2D()
  tag.roundRect(x - 1.9 * r, y - .78 * r, 3.8 * r, 1.56 * r, 3)
  c.fillStyle = salvo ? '#78311f' : '#223c36'
  c.fill(tag)
  line(c, tag, '#f2d394', 1.1)
  c.font = `bold ${r}px "Microsoft YaHei", sans-serif`
  c.textBaseline = 'middle'
  c.textAlign = 'center'
  c.fillStyle = '#ffe9b7'
  c.fillText(`${remaining}分`, x, y, 3.5 * r)
  c.restore()
}

export type Effect = { at: number; start: number; type: 'impact' | 'damage' | 'focus' | 'scout' }

// 落弹仅据己方已知的瞄准格播放，同样的反馈用于盲射与明射。
export function pulse(c: Pen, cam: Camera, effect: Effect, now: number) {
  const { at, start, type } = effect
  const t = clamp((now - start) / 900, 0, 1)
  const p = cam.cell(at)
  const fire = type === 'impact' || type === 'damage'
  const scale = cam.spacing * (type === 'impact' ? 1.55 : type === 'scout' ? 2.5 : 1)
  const r = scale * (.23 + .72 * Math.sqrt(t))
  c.save()
  c.globalAlpha = 1 - t
  const ring = new Path2D()
  ring.arc(p.x, p.y, r, 0, TAU)
  line(c, ring, fire ? '#863416' : '#244e46', 4)
  line(c, ring, fire ? '#ffce69' : '#fff5be', 2)
  if (fire) {
    const rng = seeded(at)
    for (let i = 0; i < 14; i++) {
      const a = rng() * TAU
      const d = r * (.3 + rng() * .78)
      const x = p.x + Math.cos(a) * d
      const y = p.y + Math.sin(a) * d - scale * t * .37
      wash(c, x, y, scale * (.11 + t * .24), t < .25 ? '#ff962c' : '#4a3930', .62 * (1 - t))
      dot(c, x, y, 2.7 * (1 - t), '#fff3a4')
    }
  }
  c.restore()
}
