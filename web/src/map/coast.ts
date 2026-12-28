import type { Scenario } from '../types'
import { center, extent, neighbors, PITCH, RADIUS, STEP } from './geometry.ts'
import { clamp, line, seeded, type Pen, type Point } from './ink.ts'

type Edge = { mid: Point; end: number }

// 只追踪海陆分界。外扩两行两列，边缘海面在纸边淡出，不沿地图边界生成沙滩。
export function shore(s: Scenario) {
  if (!s.cells.some(cell => cell.sea)) return
  const cols = s.width + 4, rows = s.height + 4
  const water = new Uint8Array(cols * rows)
  for (let y = 0; y < rows; y++) {
    const row = clamp(y - 2, 0, s.height - 1)
    for (let x = 0; x < cols; x++) {
      const col = clamp(x - 2, 0, s.width - 1)
      if (s.cells[row * s.width + col].sea) water[y * cols + x] = 1
    }
  }
  // 用整数格顶点拼接有向边，海岛的绕向与外轮廓自然相反。
  const edges = new Map<number, Edge>()
  const key = (p: Point) => Math.round(2 * p.y / RADIUS) * (cols * 2 + 4) + Math.round(2 * p.x / STEP)
  water.forEach((sea, i) => {
    if (!sea) return
    const p = center(i, cols)
    function corner(k: number) {
      const a = (k - .5) * Math.PI / 3
      return { x: p.x + Math.cos(a) * RADIUS - 2 * STEP, y: p.y + Math.sin(a) * RADIUS - 2 * PITCH }
    }
    neighbors(i, cols, rows).forEach((j, k) => {
      if (water[j]) return
      const a = corner(k), b = corner(k + 1)
      const at = key(a), shift = (seeded(at + 19140817)() - .5) * .35
      const mid = {
        x: (a.x + b.x) * .5 + (b.y - a.y) * shift,
        y: (a.y + b.y) * .5 - (b.x - a.x) * shift,
      }
      edges.set(at, { mid, end: key(b) })
    })
  })
  const coast = new Path2D()
  for (const start of edges.keys()) {
    const ring: Point[] = []
    let at = start
    do {
      const { mid, end } = edges.get(at)!
      ring.push(mid)
      edges.delete(at)
      at = end
    } while (at !== start)
    // 在相邻边的中点之间平滑转向，叠加细碎岬角，不抹掉只有一格宽的海峡。
    const rng = seeded(start + 123)
    const n = ring.length
    for (let i = 0; i < n; i++) {
      const p = ring[i], a = ring[(i + n - 1) % n], b = ring[(i + 1) % n]
      const left = { x: (a.x + p.x) / 2, y: (a.y + p.y) / 2 }
      const right = { x: (b.x + p.x) / 2, y: (b.y + p.y) / 2 }
      if (!i) coast.moveTo(left.x, left.y)
      for (let j = 1; j <= 6; j++) {
        const t = j / 6, u = 1 - t
        const shift = j === 6 ? 0 : (rng() - .5) * .083
        const x = u * u * left.x + 2 * u * t * p.x + t * t * right.x
        const y = u * u * left.y + 2 * u * t * p.y + t * t * right.y
        coast.lineTo(x + (right.y - left.y) * shift, y - (right.x - left.x) * shift)
      }
    }
    coast.closePath()
  }
  return coast
}

export function drawSea(c: Pen, s: Scenario, coast: Path2D, scale: number, x0: number, y0: number, w: number, height: number) {
  const x1 = x0 + w + STEP, y1 = y0 + height + STEP
  const points: (Point & { at: number })[] = []
  s.cells.forEach((cell, at) => {
    if (!cell.sea) return
    const { x, y } = center(at, s.width)
    if (x >= x0 - STEP && x <= x1 && y >= y0 - STEP && y <= y1) points.push({ x, y, at })
  })
  if (!points.length) return
  c.save()
  const { h } = extent(s.width, s.height)
  const sea = c.createLinearGradient(0, 0, 0, h)
  sea.addColorStop(0, '#6893ad')
  sea.addColorStop(.5, '#87b7bc')
  sea.addColorStop(1, '#558ca0')
  c.fillStyle = sea
  c.fill(coast)
  c.clip(coast)
  line(c, coast, '#90c3c338', 185)
  line(c, coast, '#a2cfcb53', 94)
  line(c, coast, '#b7ded268', 46)
  line(c, coast, '#e9eed0ab', 19)
  line(c, coast, '#fff6d8', 7)
  // 小浪在世界坐标中固定，缩远只保留疏朗的大波纹。
  const ripples = new Path2D()
  for (const p of points) {
    const rng = seeded(1770 + p.at)
    for (let j = 0; j < (scale < .45 ? 1 : 3); j++) {
      const x = p.x + (rng() - .5) * STEP, y = p.y + (rng() - .5) * PITCH
      const w = 7 + rng() * 15
      ripples.moveTo(x - w, y)
      ripples.bezierCurveTo(x, y - 4, x, y + 3, x + w, y - 1)
    }
  }
  line(c, ripples, '#416d8459', 1.45)
  c.translate(0, -1.6)
  line(c, ripples, '#d9f0de79', 1.35)
  c.restore()
  line(c, coast, '#605839a6', 3.2)
  line(c, coast, '#f0d292', 1.6)
}
