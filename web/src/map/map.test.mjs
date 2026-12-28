import assert from 'node:assert/strict'
import test from 'node:test'
import { Camera } from './camera.ts'
import { center, extent, neighbors, pick, STEP } from './geometry.ts'
import { gestures } from './gestures.ts'
import { boxedUnits, extendLine, lineLimit } from './fieldInput.ts'
import { distance, observation, observedBy, targetAllowed } from './observation.ts'

const boards = [[8, 6], [21, 14], [23, 15], [40, 30], [84, 54], [96, 64]]
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-7, `Expected ${a} to be near ${b}`)

function battle() {
  const cells = Array.from({ length: 21 * 14 }, () => ({ terrain: 'plain' }))
  const units = [
    { id: 'b1', at: 157, side: 'blue', kind: 'artillery' },
    { id: 'r1', at: 158, side: 'red', kind: 'infantry' },
  ]
  const visible = cells.map((_, i) => i === 157)
  const contacts = [{ at: 158, minute: 21, kind: 'infantry' }]
  const scenario = { width: 21, height: 14, cells, units, minute: 80, winner: '', visible, contacts }
  return { scenario, editing: false, side: 'blue' }
}

test('Contacts never grant occupancy and disappear on sight or after sixty minutes', () => {
  const props = battle()
  const s = props.scenario
  const view = observation(props)
  assert.deepEqual(view.units.map(u => u.id), ['b1'])
  assert.equal(view.contacts.length, 1)
  assert.equal(targetAllowed('withdraw', s.units[0], s, view.units, 158), true)
  s.minute++
  assert.equal(observation(props).contacts.length, 0)
  s.minute--
  s.visible[158] = true
  const visible = observation(props)
  assert.equal(visible.units.length, 2)
  assert.equal(visible.contacts.length, 0)
  assert.equal(targetAllowed('withdraw', s.units[0], s, visible.units, 158), false)
})

test('Editor, templates and final review have no fog or last contact overlays', () => {
  const props = battle()
  const s = props.scenario
  for (const mode of [{ editing: true }, { scenario: { ...s, winner: 'blue' } },
    { scenario: { ...s, visible: undefined } }]) {
    const view = observation({ ...props, ...mode })
    assert.equal(view.visible, undefined)
    assert.equal(view.contacts.length, 0)
    assert.equal(view.units.length, 2)
  }
})

test('Vision and range use odd-row distance, cover, hill and scout expiration', () => {
  const s = battle().scenario
  const unit = { ...s.units[0], kind: 'cavalry', stance: 'scout', until: 81 }
  for (const i of neighbors(unit.at, s.width, s.height)) {
    assert.equal(distance(unit.at, i, s.width), 1)
    assert.equal(distance(i, unit.at, s.width), 1)
  }
  s.cells[157].terrain = 'hill'
  assert.equal(observedBy(unit, s, 163), true)
  s.cells[163].terrain = 'forest'
  assert.equal(observedBy(unit, s, 163), false)
  assert.equal(observedBy(unit, s, 162), true)
  s.minute = 81
  assert.equal(observedBy(unit, s, 162), false)
  s.cells[158].terrain = 'trench'
  assert.equal(observedBy(s.units[0], s, 158), true)
})

test('Barrage can target fogged terrain two to four hexes away, orders avoid rivers', () => {
  const props = battle()
  const { scenario: s } = props
  const view = observation(props)
  const valid = (mode, at) => targetAllowed(mode, s.units[0], s, view.units, at)
  assert.deepEqual([157, 158, 159, 160, 161, 162].map(i => valid('barrage', i)),
    [false, false, true, true, true, false])
  s.cells[158].terrain = 'river'
  assert.equal(valid('move', 158), false)
  assert.equal(valid('withdraw', 158), false)
  assert.equal(valid('withdraw', 159), false)
  s.cells[158].terrain = 'bridge'
  assert.equal(valid('move', 158), true)
  assert.equal(valid('withdraw', 158), true)
})

test('Every cell center and each side of every border resolve to the right index', () => {
  for (const [cols, rows] of boards) {
    for (let i = 0; i < cols * rows; i++) {
      const p = center(i, cols)
      assert.equal(pick(p.x, p.y, cols, rows), i)
      neighbors(i, cols, rows).forEach((j, k) => {
        const a = k * Math.PI / 3
        const hit = t => pick(p.x + Math.cos(a) * t * STEP, p.y + Math.sin(a) * t * STEP, cols, rows)
        assert.equal(hit(.499), i)
        assert.equal(hit(.501), j < 0 ? null : j)
        if (j < 0) return
        assert.equal(neighbors(j, cols, rows)[(k + 3) % 6], i)
        const q = center(j, cols)
        close(Math.hypot(p.x - q.x, p.y - q.y), STEP)
      })
    }
  }
})

test('Full board fits wide, tall and narrow viewports at reset', () => {
  const cam = new Camera()
  for (const [cols, rows] of boards) {
    for (const [width, height] of [[1440, 720], [375, 612], [916, 358]]) {
      cam.resize(width, height, cols, rows)
      cam.zoom(2)
      cam.pan(-140, 80)
      cam.reset()
      const { w, h } = extent(cols, rows)
      const bottom = cam.screen({ x: w, y: h })
      assert.ok(cam.x > 0 && cam.y > 0 && bottom.x < width && bottom.y < height)
      close(cam.x, width - bottom.x)
      close(cam.y, height - bottom.y)
      close(cam.cell(1).x - cam.cell(0).x, cam.spacing)
      assert.equal(cam.hit({ x: 0, y: 0 }), null)
    }
  }
})

test('Zoom stays anchored and resize keeps the focused cell centered', () => {
  const cam = new Camera()
  cam.resize(1080, 650, 21, 14)
  const anchor = cam.cell(157)
  cam.zoom(1.75, anchor)
  close(cam.cell(157).x, anchor.x)
  close(cam.cell(157).y, anchor.y)
  cam.pan(-85, 65)
  for (let i = 0; i < 294; i++) assert.equal(cam.hit(cam.cell(i)), i)
  cam.centerOn(center(191, 21))
  cam.resize(840, 790, 21, 14)
  close(cam.cell(191).x, 420)
  close(cam.cell(191).y, 395)
  cam.resize(840, 790, 40, 30)
  close(cam.scale, cam.fit)
})

test('Large battles open at a central objective, preserve zoom on navigation and clip viewport bounds', () => {
  for (const [width, height] of [[84, 54], [96, 64]]) {
    const cam = new Camera()
    const at = height / 2 * width + width / 2
    const cells = Array.from({ length: width * height }, (_, i) => ({ objective: i === at }))
    cam.resize(1200, 702, width, height)
    assert.deepEqual(cam.viewport(), { x: 0, y: 0, width: 1, height: 1 })
    cam.openBattle({ width, height, cells })
    close(cam.width / cam.spacing, 21)
    close(cam.cell(at).x, cam.width / 2)
    close(cam.cell(at).y, cam.height / 2)
    close(cam.viewport().width, 21 / (width + .5))
    const initial = cam.spacing
    cam.centerOn(center(0, width))
    close(cam.spacing, initial)
    assert.equal(cam.viewport().x, 0)
    assert.equal(cam.viewport().y, 0)
    cam.pan(-100000, -100000)
    const end = cam.viewport()
    close(end.x + end.width, 1)
    close(end.y + end.height, 1)
    cam.zoom(.01)
    assert.deepEqual(cam.viewport(), { x: 0, y: 0, width: 1, height: 1 })
  }
})

test('Wheel frames keep their anchor and can be interrupted by a map jump', () => {
  const cam = new Camera()
  cam.resize(1050, 660, 96, 64)
  const anchor = { x: 422, y: 303 }
  const world = cam.world(anchor)
  const start = performance.now()
  cam.wheel(1.3, anchor)
  const first = cam.spacing
  for (let k = 1; k < 35; k++) {
    cam.advance(start + k * 16)
    close(cam.screen(world).x, anchor.x)
    close(cam.screen(world).y, anchor.y)
  }
  assert.ok(cam.spacing > first)
  cam.wheel(-1, anchor)
  cam.centerOn(center(123, 96))
  const jumped = cam.viewport()
  assert.equal(cam.advance(start + 740), false)
  assert.deepEqual(cam.viewport(), jumped)
})

test('Click, right click, pan, pinch, wheel, cancellation and teardown stay distinct', () => {
  const cam = new Camera()
  cam.resize(1080, 650, 21, 14)
  const target = Object.assign(new EventTarget(), {
    style: {}, setPointerCapture() {}, getBoundingClientRect: () => ({ left: 22, top: 41 }),
  })
  const clicks = []
  const release = gestures(target, cam, () => {}, (p, right) => clicks.push([cam.hit(p), right]), () => {})
  function emit(name, x, y, button = 0, id = 1) {
    const event = new Event(name, { cancelable: true })
    Object.assign(event, { clientX: x + 22, clientY: y + 41, button, pointerType: 'mouse',
      pointerId: id, deltaMode: 0, deltaY: -120 })
    target.dispatchEvent(event)
    return event
  }
  const { x, y } = cam.cell(157)
  for (const button of [0, 2]) {
    emit('pointerdown', x, y, button)
    emit('pointerup', x, y, button)
  }
  const start = cam.x
  for (const button of [0, 1, 2]) {
    emit('pointerdown', x, y, button)
    emit('pointermove', x + 30, y, button)
    emit('pointerup', x + 30, y, button)
  }
  close(cam.x, start + 90)
  emit('pointerdown', x, y)
  emit('pointerdown', x + 50, y, 0, 2)
  emit('pointermove', x + 100, y, 0, 2)
  emit('pointerup', x + 100, y, 0, 2)
  emit('pointerup', x, y)
  close(cam.scale, cam.fit * 2)
  assert.equal(emit('wheel', x, y).defaultPrevented, true)
  assert.ok(cam.scale > cam.fit * 2)
  emit('pointerdown', x, y)
  emit('pointercancel', x, y)
  release()
  emit('pointerdown', x, y)
  emit('pointerup', x, y)
  assert.deepEqual(clicks, [[157, false], [157, true]])
})

function assertContinuous(line, width, height) {
  assert.ok(line.length > 0 && line.length <= lineLimit)
  assert.equal(new Set(line).size, line.length)
  for (const [k, i] of line.entries()) {
    assert.ok(i >= 0 && i < width * height)
    if (k) assert.ok(neighbors(line[k - 1], width, height).includes(i))
  }
}

test('Fast strokes across the odd-row grid choose deterministic adjacent steps without leaving the board', () => {
  const cols = 12, rows = 9
  for (let a = 0; a < cols * rows; a++) {
    for (let b = 0; b < cols * rows; b++) {
      const forward = [a], backward = [b]
      extendLine(forward, b, cols, rows)
      extendLine(backward, a, cols, rows)
      assertContinuous(forward, cols, rows)
      assert.equal(forward.at(-1), b)
      assert.equal(forward.length, distance(a, b, cols) + 1)
      assert.deepEqual(forward, backward.reverse())
    }
  }
})

test('A repeated point is stable, backtracking erases the tail and a capped line can be redrawn', () => {
  const path = []
  for (const at of [0, 0, 95, 191]) extendLine(path, at, 96, 64)
  assert.equal(path.length, 96)
  assert.equal(path.at(-1), 95)
  extendLine(path, 10, 96, 64)
  assert.equal(path.length, 11)
  extendLine(path, 10 + 96 * 32, 96, 64)
  assert.equal(path.at(-1), 10 + 96 * 32)
  assertContinuous(path, 96, 64)
  for (let k = 0; k < 256; k++) {
    extendLine(path, (k * 173 + 49) % (96 * 64), 96, 64)
    assertContinuous(path, 96, 64)
  }
})

function commandMap() {
  const camera = new Camera()
  camera.resize(1080, 650, 21, 14)
  const canvas = Object.assign(new EventTarget(), {
    ownerDocument: { defaultView: new EventTarget(), querySelector: () => null },
    style: {}, setPointerCapture() {}, getBoundingClientRect: () => ({ left: 13, top: 24 }),
  })
  const markers = [
    { unit: { id: 'b1', side: 'blue', at: 148 }, sprite: camera.cell(150) },
    { unit: { id: 'b2', side: 'blue', at: 154 }, sprite: camera.cell(154) },
    { unit: { id: 'r1', side: 'red', at: 152 }, sprite: camera.cell(152) },
  ]
  const selected = [], drawn = [], clicked = [], previews = []
  const orders = {
    selected: ['b3'], activeId: 1, drawing: null, box: false, cancelled: 0,
    onSelect: (ids, shift) => selected.push([ids, shift]),
    onDraw: line => drawn.push(line),
    cancel: () => { orders.drawing = null; orders.cancelled++ },
  }
  const input = {
    orders: () => orders,
    friendlyAt: p => markers.find(m => m.unit.side === 'blue' && camera.hit(m.sprite) === camera.hit(p))?.unit.id,
    boxed: box => boxedUnits(box, 'blue', markers),
    preview: (box, draft) => previews.push({ box, draft: draft.slice() }),
  }
  const release = gestures(canvas, camera, () => {}, (p, right) => clicked.push([camera.hit(p), right]), () => {}, input)
  function emit(type, at, options = {}) {
    const p = camera.cell(at)
    const e = new Event(type, { cancelable: true })
    Object.assign(e, { pointerId: 1, pointerType: 'mouse', clientX: p.x + 13, clientY: p.y + 24, button: 0, ...options })
    if (type === 'keydown' || type === 'blur') canvas.ownerDocument.defaultView.dispatchEvent(e)
    else canvas.dispatchEvent(e)
    return e
  }
  function stroke(from, to, options) {
    emit('pointerdown', from, options)
    emit('pointermove', to, options)
    emit('pointerup', to, options)
  }
  return { camera, orders, markers, emit, stroke, clicked, selected, drawn, previews, release }
}

test('Shift draws a follow-on order from open terrain but preserves friendly multi-select', () => {
  const m = commandMap()
  m.orders.quickStage = 'attack'
  const sent = []
  m.orders.onDraw = (path, append) => sent.push({path,append})
  m.stroke(150, 150, {shiftKey:true})
  assert.deepEqual(m.selected, [[['b1'], true]])
  m.stroke(155, 157, {shiftKey:true})
  assert.deepEqual(sent, [{path:[155,156,157], append:true}])
  m.orders.drawing = 'defend'
  m.emit('pointerdown', 128)
  m.emit('pointermove', 131, {shiftKey:true})
  m.emit('pointerup', 131)
  assert.deepEqual(sent[1], {path:[128,129,130,131], append:true})
  m.stroke(133,135)
  assert.deepEqual(sent[2], {path:[133,134,135], append:false})
  m.orders.drawing = null
  m.orders.box = true
  m.stroke(176,128,{shiftKey:true})
  assert.deepEqual(m.selected.at(-1), [['b1','b2'],true])
  m.orders.box = false
  m.emit('pointerdown', 130, {shiftKey:true})
  m.emit('keydown', 130, {key:'Escape'})
  m.emit('pointerup', 135, {shiftKey:true})
  assert.equal(sent.length,3)
  m.release()
})

test('Field box selects friendly sprite centers only and sends the Shift modifier separately', () => {
  const m = commandMap()
  const oldX = m.camera.x
  m.stroke(128, 176)
  m.stroke(176, 128, { shiftKey: true })
  m.stroke(150, 150, { shiftKey: true })
  m.stroke(152, 152, { shiftKey: true })
  assert.deepEqual(m.selected, [[['b1', 'b2'], false], [['b1', 'b2'], true], [['b1'], true]])
  assert.equal(m.camera.x, oldX)
  assert.equal(m.previews.at(-1).box, null)
  assert.ok(m.previews.some(p => p.box?.shift))
  assert.deepEqual(m.clicked, [])
  m.stroke(152, 152)
  m.stroke(157, 157, { button: 2 })
  assert.deepEqual(m.clicked, [[152, false], [157, true]])
  for (const button of [1, 2]) {
    const x = m.camera.x
    m.stroke(150, 151, { button })
    assert.ok(m.camera.x > x)
  }
  assert.equal(m.clicked.length, 2)
  m.release()
})

test('Field line drawing previews skipped hexes, single-cell rallies and off-center release', () => {
  const m = commandMap()
  m.orders.drawing = 'defend'
  m.emit('pointerdown', 147)
  m.emit('pointermove', 159)
  assert.equal(m.previews.at(-1).draft.length, 13)
  assert.deepEqual(m.drawn, [])
  m.emit('pointerup', 157)
  assert.deepEqual(m.drawn[0], Array.from({ length: 11 }, (_, i) => 147 + i))
  m.orders.drawing = 'attack'
  m.stroke(0, 0)
  assert.deepEqual(m.drawn[1], [0])
  m.emit('pointerdown', 189)
  m.emit('pointerup', 21)
  assertContinuous(m.drawn[2], 21, 14)
  assert.equal(m.drawn[2].at(-1), 21)
  assert.deepEqual(m.clicked, [])
  m.release()
})

test('Right click, Escape, focus loss and pointer cancellation never submit a stale draft', () => {
  const m = commandMap()
  m.orders.drawing = 'attack'
  m.stroke(150, 150, { button: 2 })
  assert.equal(m.orders.cancelled, 1)
  for (const type of ['keydown', 'pointercancel', 'lostpointercapture', 'blur']) {
    m.orders.drawing = 'defend'
    m.emit('pointerdown', 140)
    m.emit('pointermove', 162)
    m.emit(type, 162, { key: 'Escape' })
    m.emit('pointerup', 162)
    assert.deepEqual(m.previews.at(-1).draft, [])
  }
  assert.equal(m.orders.cancelled, 2)
  assert.deepEqual(m.drawn, [])
  assert.deepEqual(m.clicked, [])
  m.release()
})

test('Touch defaults to pan, explicit box enables selection and pinch interrupts drawing', () => {
  const m = commandMap()
  const touch = { pointerType: 'touch' }
  const before = m.camera.x
  m.stroke(150, 151, touch)
  assert.ok(m.camera.x > before)
  m.camera.reset()
  m.orders.box = true
  m.stroke(128, 176, touch)
  assert.deepEqual(m.selected, [[['b1', 'b2'], false]])
  m.orders.drawing = 'defend'
  m.emit('pointerdown', 150, touch)
  m.emit('pointerdown', 153, { ...touch, pointerId: 2 })
  m.emit('pointermove', 155, { ...touch, pointerId: 2 })
  m.emit('pointerup', 155, { ...touch, pointerId: 2 })
  m.emit('pointerup', 150, touch)
  assert.deepEqual(m.drawn, [])
  assert.ok(m.camera.scale > m.camera.fit)
  m.release()
})
