import assert from 'node:assert/strict'
import test from 'node:test'
import { campaigns } from './campaigns.ts'
import { checkMap } from './editor/model.ts'
import { neighbors } from './map/geometry.ts'

const [ridge, rail] = campaigns
const sides = ['blue', 'red']
const indexAt = (map, column, row) => (row - 1) * map.width + column - 1

function reachable(map, start, canEnter) {
  const seen = new Set([start])
  for (const at of seen) {
    for (const next of neighbors(at, map.width, map.height)) {
      if (next !== -1 && map.cells[next].terrain !== 'river' && canEnter(next)) seen.add(next)
    }
  }
  return seen
}

test('Two distinct campaign names and the requested force and objective counts', () => {
  assert.equal(campaigns.length, 2)
  assert.equal(new Set(campaigns.map(map => map.name)).size, 2)
  for (const [map, width, height, objectiveCount, unitsPerSide] of [
    [ridge, 13, 9, 3, 4],
    [rail, 27, 17, 7, 9],
  ]) {
    assert.match(map.name, /^\p{Script=Han}{1,7}$/u)
    assert.deepEqual([map.width, map.height, map.cells.length], [width, height, width * height])
    const objectives = map.cells.filter(cell => cell.objective)
    assert.equal(objectives.length, objectiveCount)
    assert.equal(new Set(objectives.map(cell => cell.name)).size, objectiveCount)
    for (const side of sides) {
      const units = map.units.filter(unit => unit.side === side)
      assert.equal(units.length, unitsPerSide)
      assert.deepEqual(new Set(units.map(unit => unit.kind)), new Set(['infantry', 'cavalry', 'artillery']))
      const owned = objectives.filter(cell => cell.owner === side)
      assert.equal(owned.length, (objectiveCount + 1) / 4)
      assert.ok(owned.length < objectiveCount / 2)
      for (const unit of units) {
        assert.deepEqual([unit.hp, unit.morale, unit.supply], [100, 100, 100])
        assert.deepEqual([unit.path, unit.progress, unit.fighting], [null, 0, false])
        const cell = map.cells[unit.at]
        if (cell.objective) assert.equal(cell.owner, side)
      }
    }
  }
})

for (const map of campaigns) {
  test(`${map.name} round-trips through the editor and has a connected board and road network`, () => {
    const result = checkMap(JSON.parse(JSON.stringify(map)))
    assert.ok(result.scenario, 'Campaign must pass editor validation')
    for (const [at, cell] of map.cells.entries()) {
      const restored = result.scenario.cells[at]
      assert.equal(restored.terrain, cell.terrain)
      assert.equal(restored.name, cell.name)
      assert.equal(!!restored.road, !!cell.road)
      assert.equal(!!restored.objective, !!cell.objective)
      assert.equal(restored.owner || '', cell.owner || '')
    }
    assert.deepEqual(result.scenario.units, map.units)
    const land = reachable(map, map.units[0].at, () => true)
    const roads = reachable(map, map.cells.findIndex(cell => cell.road), at => map.cells[at].road)
    assert.equal(land.size, map.cells.filter(cell => cell.terrain !== 'river').length)
    assert.equal(roads.size, map.cells.filter(cell => cell.road).length)
  })
}

test('Pine Ridge has a central objective and an east road bypass', () => {
  const south = indexAt(ridge, 3, 7)
  const pass = indexAt(ridge, 6, 5)
  const north = indexAt(ridge, 9, 3)
  const fork = indexAt(ridge, 10, 5)
  assert.equal(ridge.cells[pass].objective, true)
  assert.equal(ridge.cells[pass].owner, '')
  const detour = reachable(ridge, south, at => !!ridge.cells[at].road && at !== pass)
  assert.ok(detour.has(fork) && detour.has(north))
})

test('Gray River separates the banks and each of the three bridges supports a crossing', () => {
  const south = indexAt(rail, 14, 13)
  const north = indexAt(rail, 14, 5)
  const bridges = rail.cells.flatMap((cell, at) => cell.terrain === 'bridge' ? [at] : [])
  assert.deepEqual(bridges, [5, 14, 23].map(column => indexAt(rail, column, 9)))
  const closed = reachable(rail, south, at => !bridges.includes(at))
  assert.ok(!closed.has(north), 'There must be no crossing outside the bridges')
  for (const bridge of bridges) {
    const cell = rail.cells[bridge]
    assert.ok(cell.road && cell.objective && cell.owner === '')
    const crossed = reachable(rail, south, at => !!rail.cells[at].road && (at === bridge || !bridges.includes(at)))
    assert.ok(crossed.has(north), 'Each bridge must connect both banks via roads')
  }
})
