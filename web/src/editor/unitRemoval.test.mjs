import assert from 'node:assert/strict'
import test from 'node:test'
import { begin, blankMap, change, checkDraft, checkMap, maxUnits, paint, readiness, victoryOverview } from './model.ts'
import { confirmUnitRemoval, previewUnitRemoval } from './unitRemoval.ts'

function ok(result) {
  assert.ok('scenario' in result, result.message)
  return result.scenario
}

function plan(s, selection) {
  const preview = previewUnitRemoval(s, selection)
  assert.ok(!('message' in preview), preview.message)
  return preview
}

function deploy(s, at, side, kind = 'infantry') {
  return ok(paint(s, at, { type: 'unit', side, kind }))
}

function battlefield() {
  let s = { ...blankMap('两岸', 8, 6), theater: 'east', victoryTarget: 6 }
  for (const [at, side] of [[0, 'blue'], [47, 'red']]) {
    s.cells[at] = { terrain: 'town', name: '守城', road: true, objective: true,
      owner: side, hq: side, townLevel: 3, vp: 4 }
    s = deploy(s, at, side, 'artillery')
  }
  s.cells[17] = { terrain: 'town', objective: true, townLevel: 2, name: '渡口', vp: 1 }
  s.cells[24] = { terrain: 'bridge', road: true }
  s = deploy(s, 17, 'red', 'cavalry')
  s = deploy(s, 24, 'blue')
  s = deploy(s, 8, 'blue')
  return deploy(s, 38, 'red')
}

test('Explicit picks include cell zero, ignore names and count each unit once', () => {
  const s = battlefield()
  for (const u of s.units) u.name = '同名'
  const picks = [s.units[2], s.units[0], s.units[2], s.units[1]].map(({ id, at }) => ({ id, at }))
  const p = plan(s, picks)
  assert.equal(p.base, s)
  assert.deepEqual(p.selected.map(u => u.at), [17, 0, 47])
  assert.deepEqual([p.blue, p.red], [1, 2])
  picks[0].at = 38
  picks.splice(1)
  assert.ok(Object.isFrozen(p.selected) && p.selected.every(Object.isFrozen))
  const result = ok(confirmUnitRemoval(s, p))
  assert.deepEqual(result.units, s.units.slice(3))
  assert.deepEqual(s.units.map(u => u.at), [0, 47, 17, 24, 8, 38])
})

test('Only units change, retaining roads, bridge, ownership, both HQs, levels and VP', () => {
  const s = battlefield()
  ok(checkMap(s))
  const copy = structuredClone(s)
  for (const a of [s.cells, s.units]) {
    a.forEach(Object.freeze)
    Object.freeze(a)
  }
  Object.freeze(s)
  const next = ok(confirmUnitRemoval(s, plan(s, s.units.slice(0, 4))))
  assert.deepEqual(s, copy)
  assert.equal(next.cells, s.cells)
  assert.deepEqual(next, { ...copy, units: copy.units.slice(4) })
  assert.equal(next.units[0], s.units[4])
  assert.equal(next.units[1], s.units[5])
  ok(checkMap(next))
})

test('Empty, missing, wrong cell, swapped and conflicting duplicate selections abort the entire operation', () => {
  const s = battlefield()
  const copy = structuredClone(s)
  const [a, b] = s.units
  for (const selection of [[], [0], [{ at: 0 }], [{ id: a.id }], [a, { id: 'missing', at: 47 }],
    [a, { id: b.id, at: 17 }], [a, { id: a.id, at: 47 }], [a, { id: b.id, at: '47' }],
    [a, { id: b.id, at: -1 }], [a, { id: b.id, at: 48 }], [a, { id: b.id, at: 46.5 }]]) {
    const p = previewUnitRemoval(s, selection)
    assert.ok(p.message)
    assert.ok(!('scenario' in confirmUnitRemoval(s, p)))
  }
  assert.deepEqual(s, copy)
})

test('Reject previews after map replacement, unrelated terrain edit or reuse of the same ID and cell', () => {
  const s = battlefield()
  const p = plan(s, [s.units[0]])
  const cleared = ok(paint(s, 0, { type: 'removeUnit' }))
  const replaced = deploy(cleared, 0, 'blue', 'artillery')
  assert.deepEqual(replaced.units.at(-1), s.units[0])
  for (const current of [structuredClone(s), cleared, replaced, ok(paint(s, 4, { type: 'road', enabled: true }))]) {
    const copy = structuredClone(current)
    assert.ok(confirmUnitRemoval(current, p).message)
    assert.deepEqual(current, copy)
  }
})

test('Confirmation rechecks ID, current cell and side even if the same object was mutated', () => {
  for (const field of ['at', 'id', 'side']) {
    const s = battlefield()
    const p = plan(s, s.units.slice(0, 2))
    const [a, b] = s.units
    const value = a[field]
    a[field] = b[field]
    b[field] = value
    assert.ok(confirmUnitRemoval(s, p).message)
    assert.equal(s.units.length, 6)
  }
})

test('Existing draft validator rejects duplicate IDs, overlap and invalid cells before removal', () => {
  for (const corrupt of [s => { s.units[0].id = s.units[1].id },
    s => { s.units[0].at = s.units[1].at }, s => { s.cells[24].terrain = 'river' }]) {
    const s = battlefield()
    corrupt(s)
    const result = checkDraft(s)
    assert.ok(result.message)
    assert.deepEqual(previewUnitRemoval(s, s.units), result)
  }
})

test('One history entry, exact undo and redo, stale confirmation cannot remove twice', () => {
  const h = begin(battlefield())
  const p = plan(h.present, h.present.units.slice(1, 5))
  assert.equal(h.past.length, 0)
  const next = ok(confirmUnitRemoval(h.present, p))
  const applied = change(h, next)
  assert.deepEqual(applied.past, [h.present])
  assert.equal(applied.present.units.length, 2)
  assert.ok(confirmUnitRemoval(applied.present, p).message)
  const undo = change(applied, 'undo')
  assert.equal(undo.present, h.present)
  assert.equal(change(undo, 'redo').present, next)
  assert.deepEqual(change(undo, ok(confirmUnitRemoval(undo.present, p))).future, [])
})

test('Deleting the last side or both sides leaves an editable draft, never a playable export', () => {
  const s = battlefield()
  for (const group of ['blue', 'red', 'both']) {
    const targets = s.units.filter(u => group === 'both' || u.side === group)
    const next = ok(confirmUnitRemoval(s, plan(s, targets)))
    assert.equal(next.units.length, s.units.length - targets.length)
    ok(checkDraft(next))
    assert.ok(readiness(next).problem)
    assert.equal(checkMap(next).message, readiness(next).problem)
  }
})

test('Removing an occupying unit restores the underlying score and preserves opening victory checks', () => {
  const s = battlefield()
  s.cells[17] = { ...s.cells[17], owner: 'blue', vp: 2 }
  s.cells[5] = { terrain: 'plain', objective: true, vp: 1 }
  s.cells[47].vp = 3
  ok(checkMap(s))
  assert.deepEqual(victoryOverview(s).scores, { blue: 4, red: 5 })
  const next = ok(confirmUnitRemoval(s, plan(s, [s.units[2]])))
  assert.equal(next.cells[17], s.cells[17])
  assert.deepEqual(victoryOverview(next).scores, { blue: 6, red: 3 })
  assert.match(checkMap(next).message, /开局已达胜利目标/)
})

test('All subsets give the same result as existing individual removals and preserve unaffected order', () => {
  const s = battlefield()
  for (let mask = 1; mask < 2 ** s.units.length; mask++) {
    const group = s.units.filter((_, i) => mask & (1 << i)).reverse()
    const p = plan(s, group)
    assert.equal(p.blue, group.filter(u => u.side === 'blue').length)
    assert.equal(p.red, group.filter(u => u.side === 'red').length)
    const expected = group.reduce((state, u) => ok(paint(state, u.at, { type: 'removeUnit' })), s)
    assert.deepEqual(ok(confirmUnitRemoval(s, p)), expected)
  }
})

test('Full roster on largest board frees exactly the selected slots for existing deployment', () => {
  let s = blankMap('大图', 96, 64)
  for (let i = 0; i < maxUnits; i++) s = deploy(s, s.cells.length - 1 - i, i % 2 ? 'red' : 'blue')
  const next = ok(confirmUnitRemoval(s, plan(s, s.units.slice(0, 2))))
  const full = deploy(deploy(next, 6143, 'blue'), 6142, 'red')
  assert.equal(full.units.length, maxUnits)
  assert.deepEqual(full.units.slice(-2), s.units.slice(0, 2))
  ok(checkDraft(full))
})
