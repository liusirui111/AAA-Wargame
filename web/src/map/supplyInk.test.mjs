import test from 'node:test'
import assert from 'node:assert/strict'
import { Camera } from './camera.ts'
import { neighbors } from './geometry.ts'
import { estimateSupply, operationalInk, supplyTrace } from './operations.ts'
import { drawSupplyCaption, supplyCaption } from './supplyInk.ts'

// 河岸之间只有一条横向通道，两侧敌军的相邻格仅在桥面重合。
function crossing(side = 'blue') {
  const cells = Array.from({ length: 15 }, () => ({ terrain: 'river' }))
  for (const at of [2, 6, 8, 9, 13]) cells[at] = { terrain: 'plain' }
  cells[5] = { terrain: 'town', objective: true, owner: side, name: '西站' }
  cells[7] = { terrain: 'bridge' }
  const enemy = side === 'blue' ? 'red' : 'blue'
  const units = [
    { id: 'a', side, at: 9, supply: 61 },
    { id: 'b', side: enemy, at: 2 },
    { id: 'c', side: enemy, at: 13 },
  ]
  return { width: 5, height: 3, cells, units, visible: cells.map(() => true) }
}

for (const side of ['blue', 'red']) {
  test(side + ' supply crosses one exposed flank, but two enemies close an empty bridge', () => {
    const s = crossing(side)
    const [u, enemy] = s.units
    assert.deepEqual(estimateSupply(s, u), { route: [], pinched: [7] })
    s.units.pop()
    assert.deepEqual(supplyTrace(s, u), [5, 6, 7, 8, 9])
    enemy.at = 7
    assert.deepEqual(supplyTrace(s, u), [])
    s.cells[7] = { terrain: 'town', owner: side, objective: true }
    assert.deepEqual(supplyTrace(s, u), [])
  })

  test(side + ' troops relay through crossfire, owned objectives remain sources, water never connects', () => {
    const s = crossing(side)
    const [u] = s.units
    s.units.push({ id: 'd', side, at: 7 })
    assert.deepEqual(estimateSupply(s, u), { route: [5, 6, 7, 8, 9], pinched: [] })
    s.units.pop()
    s.cells[7] = { terrain: 'bridge', owner: side, objective: true }
    assert.deepEqual(estimateSupply(s, u), { route: [7, 8, 9], pinched: [] })
    s.cells[7] = { terrain: 'river', sea: true }
    assert.deepEqual(supplyTrace(s, u), [])
  })
}

test('A hidden enemy and stale contact cannot change either the trace or danger marks', () => {
  const s = crossing()
  const [u] = s.units
  s.visible[13] = false
  s.contacts = [{ at: 13, minute: 0, kind: 'infantry' }]
  const first = estimateSupply(s, u)
  s.units.pop()
  assert.deepEqual(first, { route: [5, 6, 7, 8, 9], pinched: [] })
  assert.deepEqual(estimateSupply(s, u), first)
  assert.match(supplyCaption(s, u, first), /估算.*西站.*4 格/)
  u.cutOff = true
  assert.deepEqual(estimateSupply(s, u), { route: [], pinched: [] })
  assert.match(supplyCaption(s, u, first), /断供/)
})

test('An unseen bridge receives no mark, even if both adjacent enemies are visible', () => {
  const s = crossing()
  s.visible[7] = false
  const result = estimateSupply(s, s.units[0])
  assert.deepEqual(result, { route: [], pinched: [] })
  assert.doesNotMatch(supplyCaption(s, s.units[0], result), /断供/)
})

test('A visible pinch on an even row admits a continuous detour to the nearest reachable source', () => {
  const s = crossing()
  s.height = 5
  s.cells = Array.from({ length: 25 }, () => ({ terrain: 'plain' }))
  s.visible = s.cells.map(() => true)
  s.cells[10] = { terrain: 'town', owner: 'blue', objective: true }
  s.units.forEach((v, i) => { v.at = [14, 6, 17][i] })
  const [u] = s.units
  const before = structuredClone(s)
  const { route, pinched } = estimateSupply(s, u)
  assert(pinched.includes(12))
  assert.equal(route[0], 10)
  assert.equal(route.at(-1), 14)
  assert(route.every(at => ![6, 12, 17].includes(at)))
  for (let i = 1; i < route.length; i++) assert(neighbors(route[i - 1], 5, 5).includes(route[i]))
  assert.deepEqual(s, before)
  s.cells[14] = { terrain: 'town', objective: true, owner: 'blue' }
  const local = estimateSupply(s, u)
  assert.deepEqual(local.route, [14])
  assert.match(supplyCaption(s, u, local), /驻守/)
})

class Path {
  points = []
  moveTo(x, y) { this.points.push({ x, y }) }
  lineTo(x, y) { this.points.push({ x, y }) }
  closePath() {}
  arc() {}
  roundRect() {}
}
globalThis.Path2D = Path

class Pen {
  stack = []
  strokes = []
  labels = []
  dash = [1, 2]
  save() { this.stack.push(this.dash) }
  restore() { this.dash = this.stack.pop() }
  setLineDash(dash) { this.dash = dash }
  stroke(path) { this.strokes.push({ points: path.points, color: this.strokeStyle, dash: this.dash }) }
  fill() {}
  measureText(text) { return { width: text.length * 12 } }
  fillText(text) { this.labels.push(text) }
}

test('The supply layer starts arrows at the depot, warns on cutoff and never traces enemy selections', () => {
  const s = crossing()
  s.units.pop()
  const [u, enemy] = s.units
  const cam = new Camera()
  cam.resize(500, 330, s.width, s.height)
  const p = cam.cell(u.at)
  const positions = new Map([[u.id, p]])
  const paint = (c, selected) => operationalInk(c, cam, s, s.units, u.side, positions, 'supply', selected, false)
  const c = new Pen()
  const trace = paint(c, u)
  const dashes = c.strokes.find(stroke => stroke.dash.length && stroke.points.length)
  assert.deepEqual(dashes.points, trace.route.map(at => cam.cell(at)))
  const arrows = c.strokes.find(stroke => stroke.points.length === 12)
  assert(arrows.points[1].x > arrows.points[0].x)
  assert.deepEqual(c.dash, [1, 2])
  assert.equal(c.stack.length, 0)
  assert.equal(paint(new Pen(), enemy), undefined)
  u.cutOff = true
  const warning = new Pen()
  const blocked = paint(warning, u)
  assert.equal(blocked.route.length, 0)
  assert(warning.labels.includes('断供'))
  const avoid = [{ ...p, w: 78, h: 66 }]
  drawSupplyCaption(warning, cam, p, supplyCaption(s, u, blocked), true, avoid, 90)
  assert.equal(warning.labels.at(-1), '断供 · 剩余补给 61')
  assert.equal(avoid.length, 2)
  assert.equal(warning.stack.length, 0)
})
