import assert from 'node:assert/strict'
import test from 'node:test'
import { armyColor } from '../armyColors.ts'
import { drawArmyInk } from './armyInk.ts'
import { Camera } from './camera.ts'

class Path {
  parts = []
  moveTo(...args) { this.parts.push(['move', ...args]) }
  lineTo(...args) { this.parts.push(['line', ...args]) }
  quadraticCurveTo(...args) { this.parts.push(['curve', ...args]) }
  arc(...args) { this.parts.push(['arc', ...args]) }
  ellipse(...args) { this.parts.push(['ellipse', ...args]) }
  roundRect(...args) { this.parts.push(['badge', ...args]) }
  closePath() { this.parts.push(['close']) }
}

globalThis.Path2D = Path

class Pen {
  stack = []
  strokes = []
  labels = []
  globalAlpha = 0.96
  dash = [1, 2]
  save() {
    this.stack.push({ globalAlpha: this.globalAlpha, dash: this.dash })
  }
  restore() { Object.assign(this, this.stack.pop()) }
  setLineDash(dash) { this.dash = dash }
  stroke(path) {
    this.strokes.push({ path: path.parts, color: this.strokeStyle, dash: this.dash, alpha: this.globalAlpha })
  }
  fill() {}
  fillText(value, x, y) { this.labels.push({ value, x, y }) }
}

const cam = new Camera()
cam.resize(750, 520, 10, 7)
const scenario = { cells: Array(70).fill(null), width: 10, height: 7 }
const baseField = { activeId: null, drawing: null, selected: [] }
const army = (id, extra) => ({
  id, side: 'blue', members: [], mode: 'defend', paused: false, ...extra,
})

test('Each of the eight army slots has a distinct shared ink color', () => {
  const colors = Array.from({ length: 8 }, (_, i) => armyColor(i + 1))
  assert.equal(new Set(colors).size, 8)
  assert(colors.every((color) => /^#[0-9a-f]{6}$/i.test(color)))
  assert.throws(() => armyColor(0), /Invalid army slot/)
})

test('Reversed overlapping fronts use separate lanes and the paused army is muted', () => {
  const p = new Pen()
  drawArmyInk(p, cam, { ...scenario, armies: [
    army(1, { front: [22, 23, 24] }),
    army(2, { front: [24, 23, 22], paused: true }),
  ] }, { ...baseField, activeId: 1 }, [], new Map())
  const front = (id) => p.strokes.find((s) =>
    s.color === armyColor(id) && s.path.some(([verb]) => verb === 'curve'))
  const a = front(1)
  const b = front(2)
  assert(a && b)
  assert.notEqual(a.path[0][2], b.path[0][2])
  assert(a.alpha > b.alpha)
  assert(b.dash.length > 0)
  assert.deepEqual(p.labels.map(({ value }) => value), ['1'])
  assert.deepEqual(p.dash, [1, 2])
  assert.equal(p.globalAlpha, 0.96)
  assert.equal(p.stack.length, 0)
})

test('Offensive rally points have a directed approach and selection follows moving markers', () => {
  const p = new Pen()
  const own = { x: 141.5, y: 197.25 }
  const markerPositions = new Map([['ally', own], ['enemy-contact', { x: 520, y: 393 }]])
  drawArmyInk(p, cam, { ...scenario, armies: [
    army(3, { mode: 'attack', offensive: [24], members: ['ally'] }),
  ] }, { ...baseField, activeId: 3, selected: ['ally'] }, [], markerPositions)
  const goal = cam.cell(24)
  assert(p.strokes.some((s) => s.path.some(([verb, x, y]) => verb === 'arc' && x === goal.x && y === goal.y)))
  assert(p.strokes.some((s) =>
    s.color === armyColor(3) && s.path.some(([verb, , , x, y]) => verb === 'curve' && x === goal.x && y === goal.y)))
  assert(p.strokes.some((s) => s.path.some(([verb, x, y]) => verb === 'ellipse' && x === own.x && y === own.y)))
  assert.equal(p.labels.filter(({ value }) => value === '3').length, 2)
})

test('An uncommitted defense can be drawn without an existing army', () => {
  const p = new Pen()
  drawArmyInk(p, cam, scenario, { ...baseField, drawing: 'defend' }, [23], new Map())
  const rally = cam.cell(23)
  assert(p.strokes.some((s) =>
    s.path.some(([verb, x, y]) => verb === 'arc' && x === rally.x && y === rally.y)))
  assert.equal(p.labels.length, 0)
})

const proposal = { armyId: 2, mode: 'attack', target: 26, line: [23, 24, 25, 26] }
const orders = { ...baseField, activeId: 2, proposal }
const ownPositions = new Map([['a', { x: 140, y: 370 }], ['b', { x: 200, y: 300 }]])
const formation = {
  ...scenario,
  armies: [army(2, { members: ['a', 'b'], front: [31, 32] })],
  get units() { throw new Error('Map ink must not consult unit intelligence') },
}
const render = (field, draft = [], positions = ownPositions, camera = cam, state = formation) => {
  const pen = new Pen()
  drawArmyInk(pen, camera, state, field, draft, positions)
  assert.deepEqual(pen.dash, [1, 2])
  assert.equal(pen.globalAlpha, .96)
  assert.equal(pen.stack.length, 0)
  return pen.strokes
}
const gold = s => s.color === '#ffc438'
const shaft = s => gold(s) && s.dash.length && s.path[1]?.[0] === 'curve'
const ring = s => gold(s) && s.path.some(([verb]) => verb === 'arc')

test('Proposal starts at animated friendly centroid and marks the exact target independently of line midpoint', () => {
  const strokes = render(orders)
  assert.deepEqual(strokes.find(shaft).path[0], ['move', 170, 335])
  const goal = cam.cell(26)
  const arcs = strokes.find(ring).path.filter(([verb]) => verb === 'arc')
  assert.equal(arcs.length, 7)
  assert(arcs.every(([, x, y]) => x === goal.x && y === goal.y))
  const deployment = strokes.find(s => gold(s) && s.dash.length && s.path[1]?.[0] === 'line')
  assert.equal(deployment.path.filter(([verb]) => verb === 'line').length, 3)
  const extra = new Map(ownPositions).set('unrelated', cam.cell(5))
  assert.deepEqual(render(orders, [], extra), strokes)
  assert.deepEqual(strokes.filter(s => s.color === armyColor(2)), render({ ...orders, proposal: undefined })
    .filter(s => s.color === armyColor(2)))
})

test('A shield replaces the attack arrowhead for a defense proposal', () => {
  const head = strokes => strokes.find(s => s.color === '#ffedaa').path.map(([verb]) => verb)
  assert.deepEqual(head(render(orders)), ['move', 'line', 'line', 'line', 'close'])
  assert.deepEqual(head(render({ ...orders, proposal: { ...proposal, mode: 'defend' } })),
    ['move', 'line', 'curve', 'curve', 'close'])
})

test('Manual line input takes precedence and stale or invalid proposals leave no trace', () => {
  const plain = { ...orders, proposal: undefined }
  for (const [drawing, draft] of [['attack', []], ['defend', [23, 24]], [null, [23]]]) {
    assert.deepEqual(render({ ...orders, drawing }, draft), render({ ...plain, drawing }, draft))
  }
  for (const change of [{ target: -1 }, { line: [23, 70] }, { armyId: 3 }]) {
    assert.deepEqual(render({ ...orders, proposal: { ...proposal, ...change } }), render(plain))
  }
  assert.deepEqual(render(orders, [], new Map()), render(plain, [], new Map()))
})

test('Corner objective stays anchored across zoom levels and a coincident source needs no shaft', () => {
  const camera = new Camera()
  camera.resize(750, 520, 96, 64)
  const state = { width: 96, height: 64, cells: Array(96 * 64).fill(null) }
  state.cells[0] = { objective: true, name: '河桥' }
  const field = { ...baseField, selected: ['a'], proposal: { ...proposal, target: 0, line: [0] } }
  for (const factor of [1, 16]) {
    camera.zoom(factor)
    camera.centerOn({ x: 0, y: 0 })
    const p = camera.cell(0)
    const strokes = render(field, [], new Map([['a', p]]), camera, state)
    assert(!strokes.some(shaft))
    assert(strokes.find(ring).path.some(([verb, x, y]) => verb === 'arc' && x === p.x && y === p.y))
    assert(strokes.every(s => s.path.every(([, ...args]) => args.every(Number.isFinite))))
  }
})

const queuedArmy = army(2, {
  front: [31, 32],
  members: ['a', 'b'],
  queue: [
    { mode: 'attack', line: [23, 24, 25] },
    { mode: 'defend', line: [46, 47] },
    { mode: 'attack', line: [58] },
  ],
})
const phaseState = { ...scenario, armies: [queuedArmy] }
const activeField = { ...baseField, activeId: 2 }

function renderPhases(state = phaseState, field = activeField, draft = [], camera = cam, positions = ownPositions) {
  const p = new Pen()
  drawArmyInk(p, camera, state, field, draft, positions)
  assert.deepEqual(p.dash, [1, 2])
  assert.equal(p.globalAlpha, .96)
  return p
}

test('Only the selected army shows numbered follow-on stages beneath the active line', () => {
  const { labels, strokes } = renderPhases()
  assert.deepEqual(labels.filter(l => /[ⅡⅢⅣ]/.test(l.value)).map(l => l.value), ['Ⅱ 攻', 'Ⅲ 守', 'Ⅳ 攻'])
  const phases = strokes.filter(s => s.color === armyColor(2) && s.alpha === .74)
  assert(phases.some(s => s.dash.length > 0 && s.path.some(part => part[0] === 'curve')))
  assert(strokes.indexOf(phases.at(-1)) < strokes.findIndex(s => s.color === armyColor(2) && s.alpha === 1))
  const inactive = renderPhases(phaseState, baseField)
  const withoutQueue = renderPhases({ ...phaseState, armies: [{ ...queuedArmy, queue: undefined }] }, baseField)
  assert.deepEqual(inactive.strokes, withoutQueue.strokes)
  assert.deepEqual(inactive.labels, withoutQueue.labels)
})

test('Shift draft and golden proposal append from the same last queued phase', () => {
  const state = { ...phaseState, armies: [{ ...queuedArmy, queue: queuedArmy.queue.slice(0, 1) }] }
  const previous = cam.cell(24)
  const goal = cam.cell(58)
  const draft = renderPhases(state, { ...activeField, drawing: 'defend', appending: true }, [58])
  assert(draft.labels.some(l => l.value === 'Ⅲ 守'))
  const shaftStroke = draft.strokes.find(s => s.color === '#9d691e' && s.path[1]?.[0] === 'curve')
  const [, sx, sy] = shaftStroke.path[0]
  assert(Math.hypot(sx - previous.x, sy - previous.y) < cam.spacing * .25)
  assert(Math.hypot(sx - goal.x, sy - goal.y) > cam.spacing)
  const field = {
    ...activeField,
    proposal: { armyId: 2, target: 58, mode: 'attack', line: [58], append: true },
  }
  const proposed = renderPhases(state, field)
  assert(proposed.labels.some(l => l.value === 'Ⅲ 攻'))
  assert.deepEqual(proposed.strokes.find(shaft).path[0], ['move', previous.x, previous.y])
  const plain = renderPhases(state, { ...field, proposal: { ...field.proposal, append: false } })
  assert.deepEqual(plain.strokes.find(shaft).path[0], ['move', 170, 335])
  assert(!renderPhases(phaseState, field).strokes.some(gold))
})

test('The first appended proposal starts at the active offensive line even without visible friendly markers', () => {
  const state = {
    ...phaseState,
    armies: [{ ...queuedArmy, mode: 'attack', offensive: [43, 44, 45], queue: [] }],
  }
  const field = {
    ...activeField,
    proposal: { armyId: 2, target: 58, mode: 'attack', line: [58], append: true },
  }
  const origin = cam.cell(44)
  const output = renderPhases(state, field, [], cam, new Map())
  assert.deepEqual(output.strokes.find(shaft).path[0], ['move', origin.x, origin.y])
  assert(output.labels.some(l => l.value === 'Ⅱ 攻'))
})

test('Stage ink uses public terrain and friendly screen anchors across three zoom levels', () => {
  const cells = [...scenario.cells]
  cells[24] = { objective: true, name: '桥' }
  const state = {
    ...phaseState, cells,
    get visible() { throw new Error('Phase ink must not depend on whether a target is visible') },
    get units() { throw new Error('Phase ink must not consult unit intelligence') },
    get contacts() { throw new Error('Phase ink must not consult contacts') },
  }
  const camera = new Camera()
  camera.resize(750, 520, scenario.width, scenario.height)
  for (const spacing of [16, 55, 120]) {
    camera.scale = spacing / 88
    camera.centerOn(camera.world(camera.cell(24)))
    const target = camera.cell(24)
    const { labels, strokes } = renderPhases(state, activeField, [], camera, new Map([['a', target]]))
    const stageStrokes = strokes.filter(s => s.color === armyColor(2) && s.alpha === .74)
    assert(stageStrokes.length > 0)
    assert(stageStrokes.every(s => s.path.every(([, ...args]) => args.every(Number.isFinite))))
    assert(stageStrokes.every(s => s.path.filter(([verb]) => verb === 'line' || verb === 'move')
      .every(([, x, y]) => Math.hypot(x - target.x, y - target.y) >= spacing * .22)))
    assert(labels.filter(l => /[ⅡⅢⅣ]/.test(l.value))
      .every(l => Math.hypot(l.x - target.x, l.y - target.y) > spacing * .27))
  }
})
