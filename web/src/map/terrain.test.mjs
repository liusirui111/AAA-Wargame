import assert from 'node:assert/strict'
import test from 'node:test'
import { Topography } from './cartography.ts'
import { Camera } from './camera.ts'
import { Fog } from './fog.ts'
import { center, neighbors, STEP } from './geometry.ts'
import { relief } from './relief.ts'
import { grandCampaign } from '../grand.ts'

// 只记录画布笔迹和真实写入的像素，脚本无需启动浏览器或安装图形库。
class Path {
  curves = 0
  lines = 0
  loops = 0
  bezierCurveTo() { this.curves++ }
  lineTo() { this.lines++ }
  moveTo() {}
  quadraticCurveTo() {}
  closePath() { this.loops++ }
  ellipse() {}
}

class Canvas {
  strokes = []
  images = []
  writes = 0
  getContext() { return this }
  get canvas() { return this }
  save() {}
  restore() {}
  translate() {}
  scale() {}
  rotate() {}
  resetTransform() {}
  clearRect() {}
  fillRect() {}
  beginPath() {}
  rect() {}
  arc() {}
  clip() {}
  fill() {}
  setLineDash() {}
  stroke(path) { this.strokes.push([this.strokeStyle, path.curves, path.lines, path.loops]) }
  drawImage(image) { this.images.push(image) }
  createPattern() { return {} }
  createLinearGradient() { return { addColorStop() {} } }
  createRadialGradient() { return { addColorStop() {} } }
  createImageData(width, height) {
    return { width, height, data: new Uint8ClampedArray(width * height * 4) }
  }
  putImageData(image) { this.image = image; this.writes++ }
}
globalThis.Path2D = Path
globalThis.document = { createElement: () => new Canvas() }

test('Fog preserves isolated, perimeter and interior hidden cells on the largest board', () => {
  const cols = 96, rows = 64
  const fog = new Fog(cols, rows)
  const mask = Array.from({ length: cols * rows }, (_, i) => i % 13 !== 0)
  const hidden = 33 * cols + 49
  for (const i of neighbors(hidden, cols, rows)) mask[i] = true
  mask[hidden] = false
  const alpha = ({ x, y }) => {
    const { width, data } = fog.image
    const px = Math.floor((x + STEP) / fog.sample), py = Math.floor((y + STEP) / fog.sample)
    return data[(py * width + px) * 4 + 3]
  }
  fog.update(mask)
  mask.forEach((seen, i) => assert.equal(alpha(center(i, cols)) === 0, seen))
  assert(alpha(center(hidden, cols)) > 100)
  fog.update(mask.slice())
  assert.equal(fog.pen.writes, 1)
  mask[hidden] = true
  fog.update(mask)
  const p = center(hidden, cols)
  assert.equal(alpha(p), 0)
  for (const i of neighbors(hidden, cols, rows)) {
    const q = center(i, cols)
    assert.equal(alpha({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }), 0)
  }
})

test('Only actual hills produce relief, with stable shading and detail limited to the near view', () => {
  const s = { width: 9, height: 6, cells: Array.from({ length: 54 }, () => ({ terrain: 'plain' })) }
  assert.equal(relief(s), undefined)
  s.cells[0].terrain = s.cells[1].terrain = 'hill'
  const draw = relief(s)
  const c = new Canvas()
  draw(c, 0, 0, 850, 600, .25)
  assert.equal(c.strokes.length, 0)
  const { data, width } = c.images[0].image
  assert(data.some((value, i) => i % 4 === 3 && value > 120))
  assert(data.every((value, i) => (i >> 2) % width < width - 3 || value === 0))
  draw(c, 0, 0, 850, 600, .85)
  assert(c.strokes.some(([, , lines]) => lines > 0))
  assert.equal(c.images[0], c.images[1])
})

test('Decorative field boundaries never create road or river connections', () => {
  const s = { width: 9, height: 6, cells: Array.from({ length: 54 }, () => ({ terrain: 'plain' })) }
  const cam = new Camera()
  cam.resize(960, 600, s.width, s.height)
  const map = new Topography(s)
  map.prepare(cam, s)
  assert(!map.canvas.strokes.some(([, curves]) => curves))
  assert.equal(map.canvas.images.length, 0)
  const next = { ...s, cells: s.cells.slice() }
  next.cells[11] = next.cells[12] = { terrain: 'plain', road: true }
  next.cells[29] = next.cells[30] = { terrain: 'river' }
  map.update(next)
  assert(map.prepare(cam, next))
  assert(map.canvas.strokes.some(([color, curves]) => color === '#fff0c2' && curves === 1))
  assert(map.canvas.strokes.some(([color, curves]) => color === '#286268' && curves === 3))
})

test('Campaign retains bounded textures and reuses the viewport after a small pan', () => {
  const cam = new Camera()
  const s = grandCampaign
  cam.resize(1200, 740, s.width, s.height)
  cam.openBattle(s)
  const map = new Topography(s)
  assert(map.canvas.width <= 2304 && map.canvas.height <= 1536)
  assert(map.prepare(cam, s))
  cam.pan(10, -8)
  assert.equal(map.prepare(cam, s), false)
  cam.reset()
  assert(map.prepare(cam, s))
  assert.equal(map.prepare(cam, s), false)
})

test('Sea tiles merge across odd and even rows, retain islands and never become river segments', () => {
  const sea = { terrain: 'river', sea: true }
  const s = { width: 9, height: 6, cells: Array(54).fill(sea) }
  s.cells[22] = { terrain: 'plain' }
  const cam = new Camera()
  cam.resize(960, 600, s.width, s.height)
  const map = new Topography(s)
  assert(map.prepare(cam, s))
  const strokes = map.canvas.strokes
  assert(strokes.some(([color, , , loops]) => color === '#f0d292' && loops === 2))
  assert(strokes.some(([color, curves]) => color === '#286268' && curves === 0))
  const next = { ...s, cells: s.cells.map(cell => cell.sea ? { terrain: 'river' } : cell) }
  map.update(next)
  strokes.length = 0
  assert(map.prepare(cam, next))
  assert(!strokes.some(([color]) => color === '#f0d292'))
  assert(strokes.some(([color, curves]) => color === '#286268' && curves > 0))
})
