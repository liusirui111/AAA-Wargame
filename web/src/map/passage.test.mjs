import assert from 'node:assert/strict'
import test from 'node:test'
import { Camera } from './camera.ts'
import { center, neighbors, STEP } from './geometry.ts'
import { drawPassages, friendlyPassages, marchPosition } from './passage.ts'

const unit = (id, at, path = null, side = 'blue') => ({ id, at, path, side, progress: 0 })

test('Only intermediate allies on a displayed friendly march get an outgoing direction', () => {
  const first = unit('a', 2, [1, 0, 8, 9, 10])
  const enemy = unit('r', 9, [10, 11], 'red')
  const view = [first, unit('b', 1), unit('c', 0), unit('d', 10), enemy]
  const before = structuredClone(view)
  assert.deepEqual(friendlyPassages([first, enemy], view, 'blue', 'a'), [
    { at: 1, next: 0, selected: true },
    { at: 0, next: 8, selected: true },
  ])
  assert.deepEqual(friendlyPassages([], view, 'blue', 'a'), [])
  assert.deepEqual(friendlyPassages([first], view, 'red', null), [])
  assert.deepEqual(view, before)
  first.path = [1]
  first.waypoints = [0, 8]
  assert.deepEqual(friendlyPassages([first], view, 'blue', 'a'), [])
  first.path = null
  assert.deepEqual(friendlyPassages([first], view, 'blue', 'a'), [])
})

test('The selected route wins an intersection and repeated cells retain the first exit', () => {
  const a = unit('a', 3, [4, 11], 'red')
  const b = unit('b', 5, [4, 3, 4, 12], 'red')
  const view = [a, b, unit('c', 4, null, 'red')]
  for (const order of [[a, b], [b, a]]) {
    assert.deepEqual(friendlyPassages(order, view, 'red', 'b'), [
      { at: 4, next: 3, selected: true }, { at: 3, next: 4, selected: true },
    ])
    assert.deepEqual(friendlyPassages(order, view, 'red', 'a')[0], { at: 4, next: 11, selected: true })
  }
  for (const condition of [{ routed: true }, { stance: 'withdraw' }]) {
    assert.deepEqual(friendlyPassages([{ ...a, ...condition }], view, 'red', null), [])
  }
})

test('A friendly column with no free landing or a visible enemy at its exit is not a passage', () => {
  const u = unit('a', 0, [1, 2, 3])
  const group = [u, unit('b', 1), unit('c', 2)]
  for (const side of ['red', 'blue']) {
    assert.deepEqual(friendlyPassages([u], [...group, unit('d', 3, null, side)], 'blue', 'a'), [])
  }
  assert.equal(friendlyPassages([u], group, 'blue', 'a').length, 2)
  u.path = [1, 2, 3, 4, 5]
  assert.deepEqual(friendlyPassages([u], [...group, unit('e', 4)], 'blue', null).map(m => m.at), [1, 2, 4])
})

test('Transit never stacks two friendly markers; ordinary interpolation resumes on a free path', () => {
  const u = { ...unit('a', 8, [9, 10, 11]), progress: 0.75 }
  const start = center(8, 8)
  assert.deepEqual(marchPosition(u, 8, new Set([8, 9, 10])), start)
  assert.deepEqual(marchPosition(u, 8, new Set([8, 10])), { x: start.x + STEP * 0.75, y: start.y })
  assert.deepEqual(marchPosition({ ...u, at: 11, path: [] }, 8, new Set([11])), center(11, 8))
})

class Path {
  roundRect() {}
  moveTo() {}
  lineTo() {}
}
globalThis.Path2D = Path

class Pen {
  rotations = []
  labels = []
  depth = 0
  save() { this.depth++ }
  restore() { this.depth-- }
  translate() {}
  setLineDash() {}
  fill() {}
  stroke() {}
  fillText(text) { this.labels.push(text) }
  rotate(angle) { this.rotations.push(angle) }
}

function camera(step) {
  const cam = new Camera()
  cam.resize(960, 640, 8, 6)
  cam.scale = step / STEP
  return cam
}

test('Chevrons follow all six exits on even and odd rows, without covering the unit', () => {
  for (const at of [19, 27]) for (const figures of [false, true]) {
    const cam = camera(68)
    const p = cam.cell(at)
    for (const next of neighbors(at, 8, 6)) {
      const c = new Pen()
      const q = cam.cell(next)
      const avoid = [{ ...p, w: 60, h: figures ? 58 : 43 }]
      drawPassages(c, cam, [{ at, next, selected: true }], avoid, figures)
      assert.deepEqual(c.rotations, [Math.atan2(q.y - p.y, q.x - p.x)])
      assert.deepEqual(c.labels, ['借道'])
      assert.equal(c.depth, 0)
      assert(avoid[1].y + avoid[1].h / 2 < p.y - avoid[0].h / 2)
    }
  }
})

test('One caption per route, no labels over crowded pieces, distant overview or offscreen marks', () => {
  const marks = [18, 19, 20].map(at => ({ at, next: at + 1, selected: true }))
  const c = new Pen()
  const cam = camera(64)
  drawPassages(c, cam, marks, [], true)
  assert.deepEqual(c.labels, ['借道'])
  assert.equal(c.rotations.length, 3)
  const blocked = [{ x: 300, y: 200, w: 600, h: 400 }]
  drawPassages(c, cam, marks, blocked, true)
  drawPassages(c, camera(24), marks, [], false)
  drawPassages(c, camera(40), [{ at: 19, next: 20, selected: false }], [], false)
  cam.x = -1000
  drawPassages(c, cam, marks, [], false)
  assert.equal(c.rotations.length, 3)
  assert.equal(blocked.length, 1)
})

test('At normal battle zoom the first visible caption moves below an obstructed upper edge', () => {
  const cam = camera(42)
  const c = new Pen()
  const p = cam.cell(19)
  const avoid = [{ ...p, w: 37, h: 36 }, { x: p.x, y: p.y - 31, w: 48, h: 16 }]
  drawPassages(c, cam, [{ at: 19, next: 20, selected: true }], avoid, true)
  assert.deepEqual(c.labels, ['借道'])
  assert.equal(avoid.length, 3)
  assert(avoid[2].y - avoid[2].h / 2 > p.y + 18)
})
