import { hex, RADIUS, STEP } from './geometry.ts'
import { dot, line, seeded, TAU, wash, type Pen, type Point } from './ink.ts'

export const PAPER = '#e3d9b8'

// 小块农田跨越格线，避免地图看起来像重复拼贴的底纹。
export function fields(c: Pen, width: number, height: number) {
  const columns = Math.round(width / 98),
    rows = Math.round(height / 83)
  const dx = width / columns,
    dy = height / rows
  const colors = [
    '#cfac6e',
    '#b1b678',
    '#f1d899',
    '#e8cf88',
    '#bcbc7f',
    '#a2b27a',
    '#e9d5a9',
    '#d09f76',
    '#c8c893',
  ]
  c.fillStyle = '#d6d19f'
  c.fillRect(0, 0, width, height)

  // 周期性扭曲的田角由四块田共享，纹理边缘也使用同一批坐标和配色。
  const wrap = (n: number, period: number) => ((n % period) + period) % period
  const key = (x: number, y: number) => wrap(y, rows) * columns + wrap(x, columns)
  function corner(x: number, y: number) {
    const rng = seeded(key(x, y) + 1442)
    const u = (x * TAU) / columns,
      v = (y * TAU) / rows
    return {
      x: dx * (x + 0.54 * Math.sin(v * 2 + 0.5 * Math.sin(u)) + 0.37 * (rng() - 0.5)),
      y: dy * (y + 0.62 * Math.cos(u + 0.6 * Math.cos(v)) + 0.43 * (rng() - 0.5)),
    }
  }
  const hedges = new Path2D()
  const furrows = new Path2D()
  const edges = new Path2D()
  const mix = (a: Point, b: Point, t: number) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
  for (let row = -1; row <= rows; row++) {
    for (let col = -1; col <= columns; col++) {
      const rng = seeded(key(col, row) + 19140906)
      const corners = [corner(col, row), corner(col + 1, row), corner(col + 1, row + 1), corner(col, row + 1)]
      if (rng() < 0.46) corners.push(corners.shift()!)
      const [a, b, d, e] = corners
      const n = 1 + Math.floor(rng() * 4)
      let p = a,
        q = e
      for (let i = 1; i <= n; i++) {
        const t = i === n ? 1 : (i + rng() * 0.48 - 0.24) / n
        const r = mix(a, b, t),
          s = mix(e, d, t)
        const field = new Path2D()
        field.moveTo(p.x, p.y)
        field.lineTo(r.x, r.y)
        field.lineTo(s.x, s.y)
        field.lineTo(q.x, q.y)
        field.closePath()
        c.fillStyle = colors[Math.floor(rng() * colors.length)] + (n === 1 ? '85' : 'af')
        c.fill(field)
        edges.moveTo(p.x, p.y)
        edges.lineTo(q.x, q.y)
        edges.lineTo(s.x, s.y)
        if (rng() < 0.45) {
          const count = Math.floor(Math.hypot(r.x - p.x, r.y - p.y) / 4.2)
          for (let k = 1; k < count; k++) {
            const start = mix(p, r, k / count),
              end = mix(q, s, k / count)
            furrows.moveTo(start.x, start.y)
            furrows.lineTo(end.x, end.y)
          }
        }
        if (rng() < 0.32) {
          const start = rng() * 0.27,
            end = 0.7 + rng() * 0.3
          const count = Math.ceil(Math.hypot(p.x - q.x, p.y - q.y) / 3)
          for (let k = 0; k <= count; k++) {
            const at = mix(p, q, start + ((end - start) * k) / count)
            if (!k || rng() < 0.11) hedges.moveTo(at.x, at.y)
            else hedges.lineTo(at.x + rng() * 2 - 1, at.y + rng() * 2 - 1)
          }
        }
        p = r
        q = s
      }
    }
  }
  line(c, edges, '#887a4335', 1)
  line(c, furrows, '#84612e25', 0.95)
  line(c, hedges, '#68703a3b', 4.3)
  line(c, hedges, '#62682b84', 1.7)
  c.save()
  c.translate(-0.6, -0.9)
  line(c, hedges, '#e1e28780', 1)
  c.restore()
  const rng = seeded(1412)
  for (let i = 0; i < (width * height) / 9500; i++) {
    const x = rng() * width,
      y = rng() * height,
      r = 40 + rng() * 126
    const color = ['#89a260', '#fff3cf', '#f5e6bc', '#acbe79'][i % 4]
    for (const px of [x, x + (x < r ? width : -width)]) {
      for (const py of [y, y + (y < r ? height : -height)]) {
        if (px + r > 0 && py + r > 0 && px - r < width && py - r < height) wash(c, px, py, r, color, 0.27)
      }
    }
  }
}

export function hill(c: Pen, index: number) {
  const rng = seeded(index * 91)
  c.save()
  c.rotate(rng() * 2.4)
  c.scale(1, 0.7 + rng() * 0.2)
  wash(c, 0, 0, STEP * 0.93, '#a18155', 0.46)
  wash(c, 0, 4, STEP * 0.66, '#92754f', 0.31)
  wash(c, -9, -5, STEP * 0.5, '#fff0c3', 0.58)
  const phase = rng() * TAU
  const ridges = 6 + Math.floor(rng() * 3)
  for (let k = 1; k <= ridges; k++) {
    const radius = (k / ridges) * RADIUS
    const ring = new Path2D()
    const hatching = new Path2D()
    for (let i = 0; i <= 88; i++) {
      const a = (i / 88) * TAU
      const r =
        radius *
        (1 + 0.12 * Math.sin(3 * a + phase + k / 6) + 0.05 * Math.cos(7 * a) + 0.04 * Math.cos(11 * a + k / 4))
      const dx = Math.cos(a)
      const dy = Math.sin(a)
      const x = dx * r
      const y = dy * r
      if (i === 0) ring.moveTo(x, y)
      else ring.lineTo(x, y)
      if (k > 2 && dy > -0.1 && rng() > 0.45) {
        const t = 1.5 + rng() * 2.8
        hatching.moveTo(x, y)
        hatching.lineTo(x + dx * t, y + dy * t)
      }
    }
    ring.closePath()
    line(c, ring, k % 3 === 0 ? '#835635a0' : '#93663788', k % 3 === 0 ? 1.23 : 0.74)
    line(c, hatching, '#845d3960', 0.8)
  }
  c.restore()
}

// 光从左上投下。树冠与投影分别画，前排树木不会被后排枝叶穿透。
function crown(c: Pen, pine: boolean, tint: number) {
  if (pine) {
    const dark = ['#273e32', '#334936', '#354c37'][tint]
    const light = ['#698258', '#88a05a', '#a1aa61'][tint]
    const shade = new Path2D(),
      sun = new Path2D()
    for (let i = 0; i < 3; i++) {
      const y = -13 + i * 4.3,
        w = 3.4 + i * 0.95
      shade.moveTo(0, y)
      shade.lineTo(w, y + 8)
      shade.lineTo(0.3, y + 9)
      shade.lineTo(-w, y + 7)
      shade.closePath()
      sun.moveTo(0, y)
      sun.lineTo(-w, y + 7)
      sun.lineTo(-0.3, y + 8)
      sun.closePath()
    }
    c.fillStyle = dark
    c.fill(shade)
    c.fillStyle = light
    c.fill(sun)
  } else {
    const leaf = ['#547549', '#728c4b', '#889b50'][tint]
    const sun = ['#83a05d', '#a3b357', '#bec269'][tint]
    dot(c, 0.8, 0.6, 6.6, '#33482f')
    dot(c, 2.3, 0.6, 4.2, '#455f3c')
    dot(c, -2, -1.6, 5.1, leaf)
    dot(c, 1.4, -3.6, 3.9, leaf)
    dot(c, -3.1, -2.4, 3.1, sun)
    dot(c, 0.3, -5.4, 2.6, sun)
    dot(c, -3, -4, 1.3, '#e4e397a6')
  }
}

export function forest(c: Pen, index: number) {
  const rng = seeded(index + 4439)
  wash(c, 0, 0, STEP * 0.74, '#669045', 0.75)
  wash(c, 3, 5, STEP * 0.59, '#3d542b', 0.77)
  const trees = []
  const phase = rng() * TAU
  const conifers = 0.22 + 0.45 * rng()
  for (let j = -4; j <= 4; j++) {
    for (let i = -4; i <= 4; i++) {
      const x = i * 10.3 + rng() * 7 - 3.5 + (j % 2) * 3
      const y = j * 9.7 + rng() * 7 - 3.5
      const edge = Math.max(Math.abs(x), Math.abs(x) * 0.5 + Math.abs(y) * 0.866)
      const density = Math.sin(0.15 * x + phase) + Math.cos(0.14 * y - phase)
      const rim = 37 + 3.5 * density + Math.sin(4 * Math.atan2(y, x) + phase) * 4
      if (edge > Math.min(41, rim) || rng() < 0.09 - density * 0.09) continue
      const size = (0.78 + rng() * 0.58 + density * 0.09) * (edge > 35 ? 0.8 : 1)
      const pine = rng() < conifers
      trees.push({ x, y, size, pine, tint: Math.floor(rng() * 3) })
    }
  }
  trees.sort((a, b) => a.y - b.y)
  const shade = new Path2D()
  for (const { x, y, size, pine } of trees) {
    const length = (pine ? 12 : 9) * size
    shade.moveTo(x + 4 + length * 0.7, y + 5 + length * 0.7)
    shade.ellipse(x + 4, y + 5, length, 5.7 * size, 0.78, 0, TAU)
  }
  c.fillStyle = '#22342170'
  c.fill(shade)
  for (const { x, y, size, pine, tint } of trees) {
    c.save()
    c.translate(x, y)
    c.scale(size, size)
    c.fillStyle = '#3c3c24'
    c.fillRect(-0.75, 4, 1.6, 4)
    crown(c, pine, tint)
    c.restore()
  }
}

const townRoofs = [
  ['#9b6755', '#854c3b', '#c48b6f'],
  ['#aa795b', '#8b5b46', '#ca9b75'],
  ['#777a74', '#535a56', '#a0a199'],
  ['#8b8980', '#64645f', '#b3ad9b'],
] as const

function townHouse(
  c: Pen,
  x: number,
  y: number,
  w: number,
  h: number,
  angle: number,
  roof: (typeof townRoofs)[number],
) {
  c.save()
  c.translate(x, y)
  c.rotate(angle)
  const left = -w / 2
  const top = -h / 2
  c.fillStyle = '#3e38284d'
  c.fillRect(left + 1.5, top + 2.1, w + 0.9, h + 1.5)
  c.fillStyle = '#f1dec1'
  c.fillRect(left - 0.45, top, w + 0.9, h + 1.8)
  c.fillStyle = roof[0]
  c.fillRect(left, top, w, h / 2)
  c.fillStyle = roof[1]
  c.fillRect(left, 0, w, h / 2)
  c.fillStyle = roof[2]
  c.fillRect(left + 0.6, -0.32, w - 1.2, 0.64)
  c.fillStyle = '#483a306e'
  c.fillRect(left + 0.8, h / 2 + 0.35, 0.9, 1)
  c.fillRect(-0.4, h / 2 + 0.35, 0.8, 1)
  c.fillRect(w / 2 - 1.7, h / 2 + 0.35, 0.9, 1)
  c.restore()
}

function townCourt(c: Pen, x: number, y: number, w: number, h: number, garden: boolean) {
  c.fillStyle = '#9887635c'
  c.fillRect(x - 0.7, y - 0.7, w + 1.4, h + 1.4)
  c.fillStyle = garden ? '#a7a476' : '#d8c4a0'
  c.fillRect(x, y, w, h)
  c.fillStyle = '#f7e6c2'
  c.fillRect(x, y, w - 2, 0.65)
  c.fillRect(x, y, 0.65, h)
  if (garden) {
    dot(c, x + 2.9, y + 2.7, 1.9, '#5c694775')
    dot(c, x + 2.4, y + 2.1, 1.6, '#808657')
  }
}

function townChurch(c: Pen) {
  townCourt(c, 7, -26, 17, 20, false)
  townHouse(c, 15, -18, 13.7, 8, Math.PI / 2, townRoofs[2])
  townHouse(c, 15, -17, 10, 4.6, 0, townRoofs[3])
  // 石砌钟塔朝向纸面上方，深色尖顶在缩小后仍能与民居分开。
  c.fillStyle = '#564433'
  c.fillRect(10.6, -22, 9.8, 14.5)
  c.fillStyle = '#fff2ca'
  c.fillRect(11.3, -21, 6.5, 12.7)
  c.fillStyle = '#977959'
  c.fillRect(17, -21, 2.8, 12.7)
  c.fillStyle = '#3e3a30'
  c.fillRect(12.6, -18.6, 1.4, 4)
  c.fillRect(15.1, -18.6, 1.4, 4)
  c.fillRect(13.4, -11.9, 2.2, 4)
  const spire = new Path2D()
  spire.moveTo(15.2, -34)
  spire.lineTo(21.5, -21)
  spire.lineTo(16.6, -19)
  spire.lineTo(9.4, -21)
  spire.closePath()
  c.fillStyle = '#344047'
  c.fill(spire)
  const face = new Path2D()
  face.moveTo(15.2, -34)
  face.lineTo(16.6, -19)
  face.lineTo(9.4, -21)
  c.fillStyle = '#6a777b'
  c.fill(face)
  line(c, spire, '#30372f', 0.95)
  c.fillStyle = '#3d352c'
  c.fillRect(14.7, -38, 1.05, 6)
  c.fillRect(12.6, -36.6, 5.3, 1.15)
}

export function town(c: Pen, index: number, large: boolean) {
  const rng = seeded(index + 15)
  c.save()
  // 保留六角边缘的透明留白，让相邻道路和河岸保持连续。
  const interior = new Path2D()
  hex(interior, 0, 0, RADIUS - 5)
  c.clip(interior)
  c.rotate((rng() - 0.5) * 0.54)
  if (!large) c.scale(0.87, 0.87)
  wash(c, 0, 0, 41, '#ad8968', 0.42)

  const main = new Path2D()
  main.moveTo(-34, 3)
  main.quadraticCurveTo(-17, -1, -3, 1)
  main.quadraticCurveTo(13, 4, 33, 0)
  const lanes = new Path2D()
  lanes.moveTo(-5, -31)
  lanes.quadraticCurveTo(-9, -15, -3, 1)
  lanes.quadraticCurveTo(1, 13, -3, 30)
  lanes.moveTo(-25, 16)
  lanes.quadraticCurveTo(-17, 9, 0, 11)
  lanes.lineTo(23, 15)
  c.lineCap = 'round'
  line(c, lanes, '#9c866462', 4.3)
  line(c, lanes, '#ead9b4', 2.6)
  line(c, main, '#9175539c', 6.4)
  line(c, main, '#f2dfb9', 4.6)

  townCourt(c, -23, -18, 8, 6, true)
  townCourt(c, 9, 18, 9, 6, true)

  // 沿街排屋之间留出巷口，内侧用少量独立院落打破整齐轮廓。
  const plots = [
    [-28, -5, 8.5, 5.2, -0.16],
    [-17, -7, 9, 6.8, 0.03],
    [-29, -15, 8, 5.5, 1.46],
    [-20, -23, 10, 5.4, -0.16],
    [-12, -16, 8, 5.1, 1.55],
    [1, -12, 8.5, 5.2, 1.37],
    [3, -24, 6.5, 4.1, 1.58],
    [28, -8, 8.8, 5, -0.23],
    [-27, 9, 8, 5.3, -0.21],
    [-15, 5, 8.3, 5, 0.02],
    [7, 7, 8.5, 5.3, 0.01],
    [20, 8, 10, 5.6, -0.09],
    [29, 8, 6, 4.8, 1.44],
    [-25, 21, 8.5, 5.3, -0.51],
    [-14, 17, 9, 5.6, 0.08],
    [-11, 26, 8, 5.5, 1.44],
    [5, 20, 8.6, 5.4, 1.45],
    [20, 22, 8.8, 5.6, 1.4],
    [10, 28, 8.2, 5.5, 0.2],
  ]
  for (let i = 0; i < plots.length; i++) {
    const [x, y, w, h, angle] = plots[i]
    const tint = (i + Math.floor(rng() * townRoofs.length)) % townRoofs.length
    if (!large && i % 4 === 2) continue
    townHouse(c, x + rng() - 0.5, y + rng() - 0.5, w, h, angle + (rng() - 0.5) * 0.18, townRoofs[tint])
  }
  townChurch(c)
  c.restore()
}

export function trench(c: Pen, index = 0) {
  const rng = seeded(173 + index)
  c.save()
  c.rotate(-0.3 + (rng() - 0.5) * 0.42)
  c.save()
  c.scale(1, 0.55)
  wash(c, 0, 0, 46, '#87562c', 0.64)
  c.restore()
  for (let i = 0; i < 48; i++) {
    const x = rng() * 67 - 33,
      y = rng() * 27 - 15
    dot(c, x, y, 0.5 + rng() * 2.1, i % 2 ? '#71432489' : '#e2bf86aa')
  }
  const zig = new Path2D()
  zig.moveTo(-34, 3)
  for (let i = 0; i < 4; i++) {
    const x = i * 17 - 34
    zig.lineTo(x + 4, 3)
    zig.lineTo(x + 4, -5)
    zig.lineTo(x + 13, -5)
    zig.lineTo(x + 13, 3)
    zig.lineTo(x + 17, 3)
  }
  line(c, zig, '#734f33', 12.5)
  line(c, zig, '#dbb079', 10.7)
  c.setLineDash([2.7, 1.6])
  line(c, zig, '#f4d89b', 10)
  c.setLineDash([])
  line(c, zig, '#433023', 6.8)
  line(c, zig, '#261e18', 4.1)
  c.setLineDash([1.2, 3])
  line(c, zig, '#896344', 4.1)
  c.setLineDash([])
  const wire = new Path2D()
  wire.moveTo(-30, -16)
  wire.lineTo(30, -16)
  for (let x = -30; x <= 30; x += 10) {
    wire.moveTo(x - 2, -19)
    wire.lineTo(x + 2, -13)
    wire.moveTo(x - 2, -13)
    wire.lineTo(x + 2, -19)
  }
  line(c, wire, '#544532cc', 1.5)
  c.restore()
}
