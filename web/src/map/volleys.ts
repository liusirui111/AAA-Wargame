import type { Side, State } from '../types'
import type { Camera } from './camera'
import { clamp, dot, line, seeded, wash, type Pen, type Point } from './ink.ts'

export interface Shot {
  from: number
  at: number
  gun: boolean
  start: number
}

// 只从本队刚收到的射击战报取点。打开存档、跳转回放和重连时不补播旧炮火。
export function recentShots(before: State, after: State, side: Side, now: number): Shot[] {
  if (after.minute <= before.minute || after.minute - before.minute > 8 || after.winner) return []
  const shots: Shot[] = []
  const own = new Map(before.units.filter((u) => u.side === side).map((u) => [u.at, u.kind]))
  for (const u of after.units) if (u.side === side) own.set(u.at, u.kind)
  for (const e of after.events ?? []) {
    if (
      e.from == null ||
      e.at == null ||
      e.from === e.at ||
      e.minute <= before.minute ||
      e.minute > after.minute
    )
      continue
    const kind = own.get(e.from)
    if (!kind || !after.visible?.[e.at]) continue
    shots.push({ from: e.from, at: e.at, gun: kind === 'artillery', start: now + ((e.from * 31) % 108) })
  }
  return shots
}

export function trajectory(a: Point, b: Point, t: number, rise: number): Point {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t - 4 * rise * t * (1 - t) }
}

// 以格心为世界坐标，每帧重投影，拖动视图和变焦时炮弹仍落在原目标上。
export function drawVolley(c: Pen, cam: Camera, shot: Shot, now: number) {
  const age = now - shot.start
  if (age < 0 || cam.spacing < 32) return
  const a = cam.cell(shot.from),
    b = cam.cell(shot.at)
  const scale = clamp(cam.spacing / 98, 0.43, 1.48)
  const margin = cam.spacing
  if (
    Math.max(a.x, b.x) < -margin ||
    Math.min(a.x, b.x) > cam.width + margin ||
    Math.max(a.y, b.y) < -margin ||
    Math.min(a.y, b.y) > cam.height + margin
  )
    return
  const range = Math.hypot(b.x - a.x, b.y - a.y)
  const flight = shot.gun ? 360 : 162
  const t = Math.min(age / flight, 1)
  const rise = shot.gun ? range * 0.167 : range * 0.017
  const muzzle = {
    x: a.x + (b.x - a.x) * ((0.225 * cam.spacing) / range),
    y: a.y + (b.y - a.y) * ((0.225 * cam.spacing) / range) - scale * 10,
  }
  const goal = { x: b.x, y: b.y - scale * 5 }
  const s = scale * (shot.gun ? 1 : 0.68)
  const flame = (p: Point, life: number) => {
    if (life >= 1) return
    const r = s * (16 + 13 * life)
    wash(c, p.x, p.y, r, '#ff9025', 0.88 * (1 - life))
    wash(c, p.x, p.y, r * 0.58, '#ffe49a', 1 - life)
    dot(c, p.x, p.y, 4.8 * s * (1 - life), '#fffed5')
  }
  c.save()
  c.lineCap = 'round'
  if (t < 1) {
    flame(muzzle, age / 137)
    const head = trajectory(muzzle, goal, t, rise)
    const trail = new Path2D()
    for (let i = 0; i < 5; i++) {
      const p = trajectory(muzzle, goal, Math.max(0, t - (4 - i) * 0.047), rise)
      trail.lineTo(p.x, p.y)
    }
    line(c, trail, '#80371a99', 4.2 * s)
    line(c, trail, '#ffdb84', 2 * s)
    dot(c, head.x, head.y, 2 * s, '#fffdda')
  } else {
    const hit = age - flight
    flame(goal, hit / 168)
    const rng = seeded(shot.from * 41 + shot.at)
    const dt = hit / 1000
    for (let i = 0; i < 9; i++) {
      const v = (rng() - 0.5) * 184
      const up = 45 + rng() * 102
      const y = dt * (330 * dt - up)
      if (y > 0) continue
      dot(c, goal.x + s * v * dt, goal.y + s * y, s * 1.8, i % 2 ? '#ffe6ae' : '#503629')
    }
    for (let i = 0; i < 5; i++) {
      const x = (rng() - 0.5) * (10 + dt * 68) + dt * 16
      const y = rng() * 10 - dt * (28 + rng() * 41)
      const r = (5 + rng() * 6 + dt * 24) * s
      wash(c, goal.x + x * s, goal.y + y * s, r, i % 2 ? '#56483b' : '#e9dbc2', Math.max(0, 0.44 - dt * 0.85))
    }
  }
  c.restore()
}
