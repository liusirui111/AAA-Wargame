import assert from 'node:assert/strict'
import test from 'node:test'
import { begin, blankMap, change, checkMap, paint, readiness, setVictoryTarget, terrains, townLevel, victoryOverview } from './model.ts'

function apply(s, at, brush) {
  const result = paint(s, at, brush)
  assert.ok('scenario' in result, 'Editing should succeed')
  return result.scenario
}

const blue = { type: 'unit', side: 'blue', kind: 'infantry' }
const red = { type: 'unit', side: 'red', kind: 'artillery' }
const neutral = { type: 'objective', owner: '' }
const river = { type: 'terrain', terrain: 'river' }
const road = { type: 'road', enabled: true }

function playable(width = 8, height = 6) {
  let s = blankMap('河谷', width, height)
  s = apply(s, 0, blue)
  s = apply(s, width * height - 1, red)
  return apply(s, 10, neutral)
}

test('Minimum, legacy and maximum boards round trip through scenario JSON', () => {
  for (const s of [playable(), playable(21, 14), playable(40, 30), playable(96, 64)]) {
    assert.equal(s.cells.length, s.width * s.height)
    assert.ok(s.cells.every(c => c.terrain === 'plain'))
    assert.notEqual(s.cells[0], s.cells[1])
    const clean = checkMap(s).scenario
    assert.ok(clean)
    assert.deepEqual(checkMap(JSON.parse(JSON.stringify(clean))).scenario, clean)
  }
})

test('New maps default to 84 by 54 and the last maximum-size cell is editable', () => {
  const draft = blankMap('新地图')
  assert.deepEqual([draft.width, draft.height, draft.cells.length], [84, 54, 4536])
  assert.ok(draft.cells.every(c => c.terrain === 'plain'))
  assert.deepEqual(draft.units, [])

  const max = playable(96, 64)
  const last = 6143
  const edited = apply(max, last, { type: 'name', name: '东南角' })
  assert.equal(edited.cells[last].name, '东南角')
  assert.equal(edited.cells[last - 1].name, undefined)
  const imported = checkMap(JSON.parse(JSON.stringify(edited))).scenario
  assert.equal(imported.cells[last].name, '东南角')
  assert.equal(imported.units[1].at, last)
})

test('Opening a scenario resets stats without changing the source', () => {
  const official = playable()
  official.units[0].morale = 90
  const snapshot = structuredClone(official)
  const opened = begin(official).present
  assert.equal(opened.units[0].morale, 100)
  assert.ok(checkMap(opened).scenario)
  apply(opened, 10, { type: 'name', name: '法兰西' })
  assert.deepEqual(official, snapshot)
})

test('Independent terrain, road, objective, name and unit edits', () => {
  let s = playable()
  for (const terrain of Object.keys(terrains)) {
    s = apply(s, 8, { type: 'terrain', terrain })
    assert.equal(s.cells[8].terrain, terrain)
  }
  s = apply(s, 8, road)
  s = apply(s, 8, { type: 'name', name: '河口' })
  s = apply(s, 8, { ...blue, kind: 'cavalry' })
  for (const owner of ['blue', 'red', '']) {
    s = apply(s, 8, { type: 'objective', owner })
    assert.equal(s.cells[8].owner, owner)
  }
  s = apply(s, 8, { type: 'objective', owner: null })
  assert.deepEqual(s.cells[8], { terrain: 'trench', name: '河口', road: true })
  assert.equal(s.units.at(-1).kind, 'cavalry')
  s = apply(s, 8, { type: 'removeUnit' })
  s = apply(s, 8, { type: 'road', enabled: false })
  s = apply(s, 8, { type: 'name', name: '' })
  assert.deepEqual(s.cells[8], { terrain: 'trench' })
  assert.equal(s.units.length, 2)
})

test('River edits prevent accidental loss of roads, objectives and troops', () => {
  const s = apply(playable(), 5, road)
  for (const at of [0, 5, 10]) assert.ok(paint(s, at, river).message)
  const water = apply(s, 1, river)
  for (const brush of [road, neutral, blue]) assert.ok(paint(water, 1, brush).message)
  const bridge = apply(water, 1, { type: 'terrain', terrain: 'bridge' })
  assert.ok(checkMap(apply(apply(apply(bridge, 1, road), 1, neutral), 1, blue)).scenario)
})

test('One unit per hex, unique counters and a combined limit of 64', () => {
  let s = playable(96, 64)
  s.units[0].id = 'official-1'
  assert.ok(paint(s, 0, blue).message)
  for (let at = 1; at <= 62; at++) s = apply(s, at, blue)
  assert.equal(s.units[2].id, 'b2')
  assert.equal(s.units.length, 64)
  assert.equal(new Set(s.units.map(u => u.id)).size, 64)
  assert.ok(checkMap(s).scenario)
  assert.ok(paint(s, 63, red).message)
  s.units.push({ ...s.units[1], at: 63, id: 'r2' })
  assert.ok(checkMap(s).message)
})

test('Missing units or objectives prevent submission until fixed', () => {
  const empty = blankMap('空白', 8, 6)
  const blueOnly = apply(apply(empty, 10, neutral), 0, blue)
  const redOnly = apply(apply(empty, 10, neutral), 1, red)
  const noObjective = apply(apply(empty, 0, blue), 1, red)
  for (const s of [empty, blueOnly, redOnly, noObjective]) {
    assert.ok(readiness(s).problem)
    assert.ok(checkMap(s).message)
  }
  assert.equal(readiness(apply(noObjective, 10, neutral)).problem, '')
})

test('A continuous river blocks units and objectives until a bridge is added', () => {
  let s = playable()
  for (let i = 16; i < 24; i++) s = apply(s, i, river)
  assert.ok(checkMap(s).message)
  const isolatedObjective = apply(apply(s, 47, { type: 'removeUnit' }), 1, red)
  assert.ok(checkMap(isolatedObjective).scenario)
  assert.ok(checkMap(apply(isolatedObjective, 40, neutral)).message)
  assert.ok(checkMap(apply(s, 20, { type: 'terrain', terrain: 'bridge' })).scenario)
})

test('The river valley example in the guide is playable', () => {
  let s = blankMap('河谷', 8, 6)
  for (let i = 16; i < 24; i++) s = apply(s, i, river)
  s = apply(s, 19, { type: 'terrain', terrain: 'bridge' })
  for (const at of [11, 19, 27]) s = apply(s, at, road)
  s = apply(s, 19, neutral)
  s = apply(s, 19, { type: 'name', name: '河谷桥' })
  s = apply(s, 40, blue)
  s = apply(s, 7, { ...red, kind: 'cavalry' })
  assert.ok(checkMap(s).scenario)
})

test('Undo and redo restore map dimensions, preserve no-ops and clear abandoned edits', () => {
  const initial = begin(playable())
  assert.equal(change(initial, 'undo'), initial)
  const created = change(initial, blankMap('测试', 96, 64))
  const restored = change(created, 'undo')
  assert.equal(restored.present, initial.present)
  assert.equal(change(restored, apply(restored.present, 11, { type: 'removeUnit' })), restored)
  assert.equal(change(restored, 'redo').present, created.present)
  const edited = change(restored, apply(restored.present, 3, road))
  assert.equal(change(edited, 'redo'), edited)
  let h = edited
  for (let i = 0; i < 210; i++) h = change(h, { ...h.present, name: String(i) })
  assert.equal(h.past.length, 200)
})

test('Reject malformed dimensions, cell fields and invalid terrain or ownership', () => {
  const s = playable()
  for (const value of [null, [], 1, 'x', {}, { ...s, name: '' }, { ...s, name: '空'.repeat(33) },
    { ...s, cells: null }, { ...s, units: null }, { ...s, width: 8.5 }, { ...s, height: '6' },
    { ...s, cells: s.cells.slice(1) }, playable(7, 6), playable(8, 5), playable(97, 64), playable(96, 65)]) {
    assert.ok(checkMap(value).message)
  }
  for (const patch of [null, {}, { terrain: 'unknown' }, { terrain: 'constructor' }, { road: 1 },
    { objective: 'false' }, { owner: 'red' }, { objective: true, owner: 'other' },
    { name: '字'.repeat(21) }, { name: '\n' }, { terrain: 'river', road: true }, { terrain: 'river', objective: true }]) {
    const board = playable()
    board.cells[1] = patch === null || !Object.keys(patch).length ? patch : { terrain: 'plain', ...patch }
    assert.ok(checkMap(board).message)
  }
})

test('Reject invalid units and remove unrelated runtime fields', () => {
  const s = playable()
  for (const patch of [{ id: 'b1' }, { id: 'xxx@' }, { id: 'x'.repeat(49) }, { id: 1 },
    { name: '  ' }, { name: '字'.repeat(25) }, { kind: 'armor' }, { side: 'north' }, { at: -1 },
    { at: 0 }, { at: 48 }, { at: 1.1 }, { at: '2' }, { hp: 99 }, { morale: 101 }, { supply: 0 },
    { path: [4] }, { progress: 0.2 }, { fighting: true }]) {
    assert.ok(checkMap({ ...s, units: [s.units[0], { ...s.units[1], ...patch }] }).message)
  }
  s.cells[0].terrain = 'river'
  assert.ok(checkMap(s).message)
  s.cells[0] = { terrain: 'plain', extra: true }
  s.units[1].extra = 'ignored'
  const clean = checkMap({ ...s, minute: 123 }).scenario
  assert.ok(!('minute' in clean) && !('extra' in clean.cells[0]) && !('extra' in clean.units[1]))
})

function scoredMap(width = 8, height = 6) {
  let s = setVictoryTarget(playable(width, height), 12).scenario
  s = apply(s, 10, { type: 'objective', owner: '', vp: 5 })
  s = apply(s, 3, { type: 'terrain', terrain: 'town' })
  s = apply(s, 3, { type: 'objective', owner: 'blue', vp: 4, hq: true })
  s = apply(s, 6, { type: 'terrain', terrain: 'town' })
  return apply(s, 6, { type: 'objective', owner: 'red', vp: 8, hq: true })
}

test('Legacy scenarios stay classic until opted in and classic conversion is undoable', () => {
  const original = playable()
  assert.ok(!('victoryTarget' in checkMap(original).scenario))
  const activated = setVictoryTarget(original, 1).scenario
  assert.equal(activated.victoryTarget, 1)
  assert.equal(victoryOverview(activated).total, 1)
  assert.ok(checkMap(activated).scenario)

  const current = begin(scoredMap())
  const classic = setVictoryTarget(current.present, 0).scenario
  const swapped = change(current, classic)
  assert.ok(!('victoryTarget' in classic))
  assert.ok(classic.cells.every(cell => !cell.vp && !cell.hq))
  assert.equal(classic.cells[3].owner, 'blue')
  assert.ok(checkMap(classic).scenario)
  assert.deepEqual(change(swapped, 'undo').present, current.present)
  assert.equal(change(change(swapped, 'undo'), 'redo').present, classic)
})

test('Victory point targets must be over half the total and safe after opening capture', () => {
  const board = scoredMap()
  assert.deepEqual(victoryOverview(board).scores, { blue: 4, red: 8 })
  assert.ok(checkMap(board).scenario)
  for (const value of [0, 8, 18, -1, 11.5, '12', null]) {
    assert.ok(checkMap({ ...board, victoryTarget: value }).message)
  }
  const occupied = apply(board, 10, red)
  assert.deepEqual(victoryOverview(occupied).scores, { blue: 4, red: 13 })
  assert.match(readiness(occupied).problem, /开局已达胜利目标/)
  assert.ok(checkMap(occupied).message)

  const defaulted = structuredClone(board)
  defaulted.cells[10].vp = 0
  defaulted.victoryTarget = 9
  const clean = checkMap(defaulted).scenario
  assert.ok(clean)
  assert.equal(victoryOverview(clean).total, 13)
  assert.equal(clean.cells[10].vp, undefined)
})

test('Headquarters editing is atomic and removing an objective clears its scoring fields', () => {
  const board = scoredMap()
  assert.match(paint(board, 3, { type: 'objective', owner: 'red' }).message, /战略中枢/)
  assert.match(paint(board, 3, { type: 'terrain', terrain: 'forest' }).message, /战略中枢/)
  assert.ok(paint(board, 10, { type: 'objective', owner: 'blue', hq: true }).message)
  const converted = apply(board, 3, { type: 'objective', owner: 'red', vp: 2, hq: true })
  assert.deepEqual(converted.cells[3], { terrain: 'town', objective: true, owner: 'red', vp: 2, hq: 'red' })
  assert.deepEqual(apply(board, 3, { type: 'objective', owner: null }).cells[3], { terrain: 'town' })
  assert.equal(board.cells[3].hq, 'blue')
})

test('Both sides require headquarters and a draft cannot start with all of one side captured', () => {
  const board = scoredMap()
  const solo = apply(board, 3, { type: 'objective', owner: 'blue', hq: false })
  assert.match(checkMap(solo).message, /双方须各有/)
  const captured = setVictoryTarget(apply(board, 3, red), 16).scenario
  assert.deepEqual(victoryOverview(captured).scores, { blue: 0, red: 12 })
  assert.match(checkMap(captured).message, /开局已全被占领/)
  for (const patch of [{ hq: 'red' }, { terrain: 'forest' }, { owner: '' }, { hq: true }]) {
    const invalid = structuredClone(board)
    Object.assign(invalid.cells[3], patch)
    assert.ok(checkMap(invalid).message)
  }
  for (const vp of [-1, 21, 1.5, '3']) {
    const invalid = structuredClone(board)
    invalid.cells[10].vp = vp
    assert.ok(checkMap(invalid).message)
  }
  const nonObjective = structuredClone(board)
  nonObjective.cells[11].vp = 3
  assert.ok(checkMap(nonObjective).message)
})

test('Enemy deployment on even one of multiple headquarters blocks a new game', () => {
  let s = setVictoryTarget(scoredMap(), 16).scenario
  s = apply(s, 4, { type: 'terrain', terrain: 'town' })
  s = apply(s, 4, { type: 'objective', owner: 'blue', vp: 1, hq: true })
  assert.ok(checkMap(s).scenario)
  const conflict = apply(s, 3, red)
  assert.match(readiness(conflict).problem, /4 列 1 行.*战略中枢/)
  assert.equal(checkMap(conflict).message, readiness(conflict).problem)
  assert.ok(checkMap(apply(s, 3, blue)).scenario)
})

test('A 96 by 64 eastern scenario round trips theater, coast, target, weighted points and headquarters', () => {
  const board = { ...scoredMap(96, 64), name: '东线试验', theater: 'east' }
  const sea = { type: 'terrain', terrain: 'river', sea: true }
  const coast = apply(apply(board, 5, sea), 7, sea)
  const opened = begin(coast).present
  const imported = checkMap(JSON.parse(JSON.stringify(opened))).scenario
  assert.ok(imported)
  assert.deepEqual([imported.width, imported.height, imported.theater, imported.victoryTarget], [96, 64, 'east', 12])
  assert.deepEqual(imported.cells[3], { terrain: 'town', objective: true, owner: 'blue', vp: 4, hq: 'blue' })
  assert.deepEqual(imported.cells[10], { terrain: 'plain', objective: true, vp: 5 })
  assert.deepEqual(checkMap(JSON.parse(JSON.stringify(imported))).scenario, imported)
  assert.deepEqual(imported.cells[5], { terrain: 'river', sea: true })
  assert.ok(setVictoryTarget(imported, 0).message)
  assert.ok(checkMap({ ...playable(), theater: 'east' }).message)
  assert.ok(checkMap({ ...coast, theater: 'west' }).message)
  const edited = apply(imported, 5, river)
  assert.deepEqual(edited.cells[5], { terrain: 'river' })
})

test('Sea prevents construction and rejects mismatched terrain or flags', () => {
  const board = playable()
  const coast = apply(board, 5, { type: 'terrain', terrain: 'river', sea: true })
  for (const brush of [road, neutral, blue]) assert.ok(paint(coast, 5, brush).message)
  for (const patch of [{ terrain: 'plain' }, { sea: 'true' }, { road: true }, { objective: true }]) {
    const invalid = structuredClone(coast)
    Object.assign(invalid.cells[5], patch)
    assert.ok(checkMap(invalid).message)
  }
  assert.ok(checkMap(apply(coast, 5, { type: 'terrain', terrain: 'plain' })).scenario)
})

test('Town levels survive JSON, ownership and scoring changes without rewriting points', () => {
  const base = apply(playable(), 10, { type: 'terrain', terrain: 'town' })
  assert.equal(checkMap(base).scenario.cells[10].townLevel, undefined)
  for (const level of [1, 2, 3]) {
    const board = apply(base, 10, { ...neutral, townLevel: level })
    const round = checkMap(JSON.parse(JSON.stringify(board))).scenario
    assert.equal(round.cells[10].townLevel, level)
    assert.equal(round.cells[10].vp, undefined)
    assert.equal(apply(round, 10, { ...neutral, owner: 'blue' }).cells[10].townLevel, level)
    for (const brush of [{ ...neutral, townLevel: null }, { ...neutral, owner: null }, { type: 'terrain', terrain: 'hill' }]) {
      assert.equal(apply(round, 10, brush).cells[10].townLevel, undefined)
    }
  }
  for (const [vp, expected] of [[undefined, 1], [2, 1], [3, 2], [4, 3], [9, 3]]) {
    const cell = { ...base.cells[10], vp }
    assert.equal(townLevel(cell), expected)
    assert.equal(townLevel({ ...cell, hq: 'blue' }), 3)
    assert.equal(townLevel({ ...cell, hq: 'blue', townLevel: 1 }), 1)
  }
  const scored = setVictoryTarget(base, 10).scenario
  const updated = apply(apply(scored, 10, { ...neutral, vp: 5 }), 10, { ...neutral, townLevel: 1 })
  assert.equal(updated.cells[10].vp, 5)
  assert.equal(setVictoryTarget(updated, 0).scenario.cells[10].townLevel, 1)
})

test('Reject invalid levels and non-town or non-objective levels', () => {
  for (const patch of [ ...[0, 4, 1.5, null, true, '2'].map(townLevel => ({ townLevel })),
    { terrain: 'plain', townLevel: 1 }, { objective: false, townLevel: 2 }]) {
    const s = playable()
    Object.assign(s.cells[10], { terrain: 'town' }, patch)
    assert.ok(checkMap(s).message)
  }
  assert.ok(paint(playable(), 10, { ...neutral, townLevel: 2 }).message)
})

test('National editor retains ownership and leaves legacy maps unmarked', () => {
  let s = { ...scoredMap(), theater: 'east' }
  assert.equal(apply(s, 1, red).units.at(-1).nation, undefined)
  assert.equal(apply(s, 4, { type: 'objective', owner: 'red' }).cells[4].nation, undefined)
  s.units[0].nation = s.cells[3].nation = 'russia'
  s.units[1].nation = s.cells[6].nation = 'austria'
  s = apply(s, 1, blue)
  s = apply(s, 2, { ...red, redNation: 'austria' })
  s = apply(s, 4, red)
  assert.deepEqual(s.units.slice(-3).map(u => u.nation), ['russia', 'austria', 'germany'])
  s = apply(s, 8, { type: 'objective', owner: 'red', redNation: 'austria' })
  s = apply(s, 8, { type: 'terrain', terrain: 'town' })
  assert.equal(checkMap(s).scenario.cells[8].nation, 'austria')
  s = apply(s, 8, { type: 'objective', owner: 'red', redNation: 'germany' })
  assert.equal(s.cells[8].nation, 'germany')
  s = apply(s, 8, { type: 'objective', owner: 'blue' })
  assert.equal(s.cells[8].nation, 'russia')
  for (const owner of ['', null]) assert.equal(apply(s, 8, { type: 'objective', owner }).cells[8].nation, undefined)
  for (const value of [undefined, 'germany', 'unknown', null]) {
    const broken = structuredClone(s)
    broken.units[0].nation = value
    assert.ok(checkMap(broken).message)
    broken.units[0].nation = 'russia'
    broken.cells[3].nation = value
    assert.ok(checkMap(broken).message)
  }
  assert.ok(checkMap({ ...s, theater: undefined }).message)
})
