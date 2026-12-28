import type { Cell, Scenario } from '../types'
import { center, extent, MARGIN, neighbors, STEP } from './geometry.ts'
import { grain, line, seeded, type Pen, type Point } from './ink.ts'
import { fields, forest, hill, town, trench } from './landscape.ts'
import { relief } from './relief.ts'
import { drawSea, shore } from './coast.ts'
import type { Camera } from './camera'

export function sheet(w: number, h: number) {
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(w)
  canvas.height = Math.ceil(h)
  const pen = canvas.getContext('2d')!
  pen.lineJoin = pen.lineCap = 'round'
  return pen
}

// 边界以外不绘制可交互的格子，远景的田野和林地随地图一起移动。
export function countryside() {
  const c = sheet(896, 896)
  fields(c, 896, 896)
  const rng = seeded(1914)
  for (let i = 0; i < 21; i++) {
    c.save()
    c.translate(72 + rng() * 752, 72 + rng() * 752)
    c.scale(.85, .85)
    if (i % 3) forest(c, i)
    else hill(c, i)
    c.restore()
  }
  c.fillStyle = '#e8dbbc69'
  c.fillRect(0, 0, 896, 896)
  grain(c, 6)
  return c.canvas
}

function along(p: Point, angle: number, length: number) {
  return { x: p.x + Math.cos(angle) * length, y: p.y + Math.sin(angle) * length }
}

// 河道和道路都按邻格连续描边。两边已有更短的连接时不再画三角形的第三条边。
function trace(s: Scenario, water: boolean, bridges: { p: Point; angle: number }[]) {
  const path = new Path2D()
  const linked = (i: number) => {
    const cell = s.cells[i]
    if (cell?.sea) return false
    return water ? cell?.terrain === 'river' || cell?.terrain === 'bridge' : cell?.road && cell.terrain !== 'river'
  }
  const nodes = s.cells.map((cell, i) => {
    if (!linked(i)) return
    const ring = neighbors(i, s.width, s.height)
    const links = ring.filter((j, k) => linked(j) &&
      (k % 3 !== 0 || !(linked(ring[(k + 1) % 6]) || linked(ring[(k + 5) % 6]))))
    const rng = seeded(i + (water ? 1871 : 1815))
    const p = center(i, s.width)
    const bridge = cell.terrain === 'bridge'
    if (!bridge) {
      p.x += (rng() - .5) * (water ? 22 : 6)
      p.y += (rng() - .5) * (water ? 22 : 6)
    }
    const first = links.length ? center(links[0], s.width) : along(p, water ? -.22 : 1.35, STEP)
    // 河口只延伸到最近一片海岸，海洋内部不参与河网寻邻。
    const mouth = water && links.length < 2 ? ring.find(j => s.cells[j]?.sea) : undefined
    const second = links.length > 1 ? center(links[1], s.width) : mouth != null ? center(mouth, s.width) : p
    const angle = Math.atan2(first.y - second.y, first.x - second.x)
      + (bridge ? 0 : (rng() - .5) * (water ? 1.04 : .26))
    if (water && bridge) bridges.push({ p, angle: angle + Math.PI / 2 })
    const exit = links.length === 1 && ring[(ring.indexOf(links[0]) + 3) % 6] < 0
    return { p, angle, links, exit, bridge, mouth }
  })

  // 每个转折点使用公共切线，让河流在跨格处保持平滑。
  nodes.forEach((a, i) => {
    if (!a) return
    const { p, angle, links, exit, bridge, mouth } = a
    if (mouth != null) {
      const q = center(mouth, s.width)
      const tangent = along(p, angle, -STEP * .3)
      path.moveTo(p.x, p.y)
      path.quadraticCurveTo(tangent.x, tangent.y, q.x, q.y)
    } else if (links.length < 2 && (exit || water || bridge || !links.length)) {
      const d = exit ? MARGIN : STEP * .4
      const start = along(p, angle, -d)
      const end = along(p, angle, links.length ? 0 : d)
      const control = along(p, angle + (water ? .3 : .12), -d * .7)
      const handle = along(end, angle, -d * .45)
      path.moveTo(start.x, start.y)
      path.bezierCurveTo(control.x, control.y, handle.x, handle.y, end.x, end.y)
    }
    for (const j of links) {
      if (j <= i) continue
      const b = nodes[j]!
      const q = b.p
      const direct = Math.atan2(q.y - p.y, q.x - p.x)
      const d = STEP * (water ? .38 : .27)
      const u = links.length > 2 ? along(p, direct, d) : along(p, angle, links[0] === j ? d : -d)
      const v = b.links.length > 2 ? along(q, direct, -d) : along(q, b.angle, b.links[0] === i ? d : -d)
      path.moveTo(p.x, p.y)
      path.bezierCurveTo(u.x, u.y, v.x, v.y, q.x, q.y)
    }
  })
  return path
}

function prepareNetworks(s: Scenario) {
  const bridges: { p: Point; angle: number }[] = []
  const rivers = trace(s, true, bridges)
  const roads = trace(s, false, bridges)
  return { bridges, rivers, roads }
}

function networks(c: Pen, { roads, rivers, bridges }: ReturnType<typeof prepareNetworks>, overview: boolean) {
  // 滩地先打底，让公路在抵达桥头之前保持清晰。水面用断续高光保留流速变化。
  line(c, rivers, '#63814226', 52)
  line(c, rivers, '#51734534', 35)
  line(c, roads, '#724528c7', overview ? 10 : 7.4)
  line(c, roads, '#fff0c2', overview ? 6 : 5)
  if (!overview) line(c, roads, '#bd8a54', 1.8)
  c.setLineDash([14, 7, 3, 9, 7, 16, 4, 10])
  line(c, rivers, '#6977377a', 28)
  c.setLineDash([])
  line(c, rivers, '#6c7746', 24)
  line(c, rivers, '#d3c17e', 21)
  line(c, rivers, '#f1e6b3', 18.8)
  c.setLineDash([7, 15, 28, 10, 4, 2, 3, 12])
  line(c, rivers, '#4c857f', 17.8)
  c.setLineDash([])
  line(c, rivers, '#286268', 16)
  line(c, rivers, '#5099a4', 13.6)
  line(c, rivers, '#6fb7ba', 10)
  c.save()
  c.translate(-1, -1)
  c.setLineDash([18, 7, 2, 8, 32, 6, 5, 11])
  line(c, rivers, '#b0e1d782', 5.4)
  c.translate(-.4, -1.3)
  c.setLineDash([9, 4, 3, 21, 14, 17])
  line(c, rivers, '#e9f8dece', 1.5)
  c.restore()
  for (const { p, angle } of bridges) {
    c.save()
    c.translate(p.x, p.y)
    c.rotate(angle)
    c.fillStyle = '#372b1c68'
    c.fillRect(-18, -7, 40, 18)
    c.fillStyle = '#443729'
    c.fillRect(-20, -8, 40, 16)
    c.fillStyle = '#b78048'
    c.fillRect(-20, -6, 40, 12)
    c.fillStyle = '#efd59c'
    for (let x = -19; x < 20; x += 4) c.fillRect(x, -5, 2.9, 10)
    for (const y of [-7.5, 5.5]) {
      c.fillStyle = '#e7ce9b'
      c.fillRect(-19, y, 38, 1.6)
      for (const x of [-17, 16]) {
        c.fillStyle = '#433b2e'
        c.fillRect(x - 3, y - 3, 7, 8)
        c.fillStyle = '#b7a688'
        c.fillRect(x - 2, y - 2, 5, 5)
        c.fillStyle = '#fff2c8'
        c.fillRect(x - 2, y - 2, 5, 1.6)
      }
    }
    c.restore()
  }
}

export class Topography {
  private pen: Pen
  private paper: CanvasPattern
  private cells: Cell[] = []
  private stamps = new Map<string, HTMLCanvasElement>()
  private hills: ReturnType<typeof relief>
  private coast: ReturnType<typeof shore>
  private paths!: ReturnType<typeof prepareNetworks>
  private width: number
  private height: number
  x = 0
  y = 0
  resolution = 0

  constructor(s: Scenario) {
    const { w, h } = extent(s.width, s.height)
    this.width = Math.ceil(w + MARGIN * 2)
    this.height = Math.ceil(h + MARGIN * 2)
    this.pen = sheet(Math.min(this.width, 2304), Math.min(this.height, 1536))
    const paper = sheet(1152, 1024)
    fields(paper, paper.canvas.width, paper.canvas.height)
    grain(paper, 1914)
    this.paper = this.pen.createPattern(paper.canvas, 'repeat')!
    this.update(s)
  }

  get canvas() { return this.pen.canvas }

  // 同类图案准备多枚印章，限制大地图缓存占用。整幅合成能避免裁切处出现线条接缝。
  private stamp(cell: Cell, index: number) {
    const seed = (index * 11 + Math.floor(index / 19)) % (cell.terrain === 'trench' ? 7 : 23)
    const large = cell.terrain === 'town' && !!cell.objective
    const overview = this.resolution < .45
    const key = `${cell.terrain}-${large}-${seed}-${overview}`
    const ready = this.stamps.get(key)
    if (ready) return ready
    const c = overview ? sheet(48, 48) : sheet(144, 144)
    if (overview) c.scale(1 / 3, 1 / 3)
    c.translate(72, 72)
    if (cell.terrain === 'forest') forest(c, seed)
    if (cell.terrain === 'town') town(c, seed, large)
    if (cell.terrain === 'trench') trench(c, seed)
    this.stamps.set(key, c.canvas)
    return c.canvas
  }

  update(s: Scenario) {
    const changed = s.cells.some((cell, i) => {
      const prev = this.cells[i]
      return !prev || cell.terrain !== prev.terrain || cell.road !== prev.road ||
        cell.objective !== prev.objective || cell.sea !== prev.sea
    })
    if (!changed) return
    if (s.cells.some((cell, i) => (cell.terrain === 'hill') !== (this.cells[i]?.terrain === 'hill'))) {
      this.hills = relief(s)
    }
    if (s.cells.some((cell, i) => cell.sea !== this.cells[i]?.sea)) this.coast = shore(s)
    this.cells = s.cells
    this.paths = prepareNetworks(s)
    this.resolution = 0
  }

  // 底图纹理大小固定，镜头附近多画一圈。拖动未越过缓存边界时只平移精灵。
  prepare(cam: Camera, s: Scenario) {
    const { width, height } = this.canvas
    const left = Math.max(-MARGIN, -cam.x / cam.scale)
    const top = Math.max(-MARGIN, -cam.y / cam.scale)
    const right = Math.min(this.width - MARGIN, (cam.width - cam.x) / cam.scale)
    const bottom = Math.min(this.height - MARGIN, (cam.height - cam.y) / cam.scale)
    const full = Math.min(width / this.width, height / this.height)
    const target = Math.min(1, Math.max(full, .74 * cam.zoomOutRatio * Math.min(width / (right - left), height / (bottom - top))))
    if (this.resolution && target <= this.resolution * 1.65 && left >= this.x - .01 && top >= this.y - .01 &&
        right <= this.x + width / this.resolution + .01 && bottom <= this.y + height / this.resolution + .01) return false
    this.resolution = target
    const spanX = width / target, spanY = height / target
    this.x = Math.max(-MARGIN, Math.min((left + right - spanX) / 2, this.width - MARGIN - spanX))
    this.y = Math.max(-MARGIN, Math.min((top + bottom - spanY) / 2, this.height - MARGIN - spanY))
    const c = this.pen
    c.clearRect(0, 0, width, height)
    c.save()
    c.scale(target, target)
    c.translate(-this.x - MARGIN, -this.y - MARGIN)
    c.beginPath()
    c.rect(0, 0, this.width, this.height)
    c.clip()
    c.fillStyle = this.paper
    c.fillRect(0, 0, this.width, this.height)
    c.save()
    c.translate(MARGIN, MARGIN)
    this.hills?.(c, this.x, this.y, spanX, spanY, target)
    for (const kind of ['forest', 'town', 'trench'] as const) {
      if (kind === 'town') {
        networks(c, this.paths, target < .45)
        if (this.coast) drawSea(c, s, this.coast, target, this.x, this.y, spanX, spanY)
      }
      s.cells.forEach((cell, i) => {
        if (cell.terrain !== kind) return
        const p = center(i, s.width)
        if (p.x < this.x - 72 || p.x > this.x + spanX + 72 || p.y < this.y - 72 || p.y > this.y + spanY + 72) return
        c.drawImage(this.stamp(cell, i), Math.round(p.x + MARGIN) - MARGIN - 72, Math.round(p.y + MARGIN) - MARGIN - 72, 144, 144)
      })
    }
    c.restore()
    c.restore()
    fadeMargins(c, this.x, this.y, target, this.width, this.height)
    return true
  }
}

function fadeMargins(c: Pen, left: number, top: number, scale: number, width: number, height: number) {
  // 四周留出一圈晕开的纸边，与铺满视口的远景融合。
  const x = -(left + MARGIN) * scale, y = -(top + MARGIN) * scale
  const d = MARGIN * scale
  c.save()
  c.globalCompositeOperation = 'destination-out'
  for (const [sx, sy, dx, dy] of [[x, 0, d, 0], [x + width * scale, 0, -d, 0],
    [0, y, 0, d], [0, y + height * scale, 0, -d]]) {
    const fade = c.createLinearGradient(sx, sy, sx + dx, sy + dy)
    fade.addColorStop(0, '#000')
    fade.addColorStop(1, '#0000')
    c.fillStyle = fade
    c.fillRect(sx, sy, dx || c.canvas.width, dy || c.canvas.height)
  }
  c.restore()
}
