import assert from 'node:assert/strict'
import test from 'node:test'
import { bridgehead as map } from '../bridgehead.ts'
import { checkMap } from '../editor/model.ts'
import { center, extent, neighbors } from './geometry.ts'
import { distance, observation, observedBy, targetAllowed } from './observation.ts'

const entries = map.cells.map((cell, at) => ({ ...cell, at }))
const named = name => entries.find(cell => cell.name === name)
const unit = id => map.units.find(candidate => candidate.id === id)
const bridge = named('榆石桥')
const ford = named('磨坊桥')
const blueTown = named('南榆村')
const redTown = named('白榛镇')
const range = (a, b) => distance(a, b, map.width)
const state = { ...map, minute: 0, winner: '' }

function reach(start, canEnter) {
  const seen = new Set([start])
  for (const at of seen) {
    for (const next of neighbors(at, map.width, map.height)) {
      if (next >= 0 && canEnter(entries[next])) seen.add(next)
    }
  }
  return seen
}

test('Bridgehead is legal in the editor and both sides can recruit without a starting majority', () => {
  assert.equal(map.name, '桥头反击战')
  assert.deepEqual([map.width, map.height, map.cells.length], [17, 11, 187])
  const result = checkMap(JSON.parse(JSON.stringify(map)))
  assert.ok(result.scenario, 'Scenario must pass editor validation')
  assert.deepEqual(result.scenario.units, map.units)
  assert.equal(entries.filter(cell => cell.objective).length, 5)
  for (const [side, town] of [['blue', blueTown], ['red', redTown]]) {
    const troops = map.units.filter(candidate => candidate.side === side)
    assert.equal(troops.length, 9)
    assert.deepEqual(new Set(troops.map(candidate => candidate.kind)), new Set(['infantry', 'cavalry', 'artillery']))
    assert.equal(entries.filter(cell => cell.objective && cell.owner === side).length, 2)
    assert.ok(town.objective && town.terrain === 'town' && town.owner === side)
    assert.ok(!map.units.some(candidate => candidate.at === town.at))
    for (const candidate of troops) {
      assert.deepEqual([candidate.hp, candidate.morale, candidate.supply], [100, 100, 100])
      if (entries[candidate.at].objective) assert.equal(entries[candidate.at].owner, side)
    }
  }
})

test('The tributary runs diagonally across all terrain types and the main bridge is centered', () => {
  const wet = cell => cell.terrain === 'river' || cell.terrain === 'bridge'
  const water = entries.filter(wet)
  const west = water.find(cell => cell.at % map.width === 0)
  const east = water.find(cell => cell.at % map.width === map.width - 1)
  assert.ok(west && east && range(west.at, east.at) >= map.width - 2)
  assert.ok(Math.floor(west.at / map.width) - Math.floor(east.at / map.width) >= 4)
  assert.equal(reach(west.at, wet).size, water.length)
  for (const terrain of ['forest', 'hill', 'trench', 'plain', 'town', 'river', 'bridge']) {
    assert.ok(entries.some(cell => cell.terrain === terrain), terrain)
  }
  const point = center(bridge.at, map.width)
  const bounds = extent(map.width, map.height)
  assert.ok(Math.abs(point.x / bounds.w - 0.5) < 0.06)
  assert.ok(Math.abs(point.y / bounds.h - 0.5) < 0.06)
})

test('Either side can cross by either road bridge and closing both separates the banks', () => {
  const crossings = entries.filter(cell => cell.terrain === 'bridge')
  assert.deepEqual(new Set(crossings.map(cell => cell.at)), new Set([bridge.at, ford.at]))
  const road = cell => cell.road && cell.terrain !== 'river'
  assert.ok(entries.every(cell => !cell.road || road(cell)))
  assert.equal(reach(blueTown.at, road).size, entries.filter(road).length)
  assert.equal(reach(redTown.at, cell => cell.terrain !== 'river').size,
    entries.filter(cell => cell.terrain !== 'river').length)
  for (const [start, end] of [[blueTown.at, redTown.at], [redTown.at, blueTown.at]]) {
    assert.ok(!reach(start, cell => cell.terrain !== 'river' && cell.terrain !== 'bridge').has(end))
    for (const crossing of crossings) {
      assert.ok(crossing.road)
      assert.ok(reach(start, cell => road(cell) &&
        (cell.terrain !== 'bridge' || cell.at === crossing.at)).has(end))
    }
  }
})

test('Blue infantry and cavalry flank the same bridge defender with visible direct-fire artillery support', () => {
  const [infantry, cavalry, gun, defender] = ['b1', 'b2', 'b3', 'r1'].map(unit)
  assert.equal(defender.at, bridge.at)
  assert.deepEqual([infantry.kind, cavalry.kind, gun.kind], ['infantry', 'cavalry', 'artillery'])
  assert.deepEqual([range(infantry.at, bridge.at), range(cavalry.at, bridge.at)], [1, 1])
  assert.ok(range(infantry.at, cavalry.at) > 1)
  assert.ok([2, 3].includes(range(gun.at, bridge.at)))
  assert.ok(!observedBy(gun, state, bridge.at) && observedBy(infantry, state, bridge.at))
  for (const attacker of [infantry, cavalry, gun]) {
    const radius = attacker.kind === 'artillery' ? 3 : 1
    const targets = map.units.filter(enemy => enemy.side !== attacker.side &&
      range(attacker.at, enemy.at) <= radius &&
      map.units.some(spotter => spotter.side === attacker.side && observedBy(spotter, state, enemy.at)))
    const closest = Math.min(...targets.map(enemy => range(attacker.at, enemy.at)))
    const nearest = targets.filter(enemy => range(attacker.at, enemy.at) === closest)
    assert.deepEqual(nearest.map(enemy => enemy.id), [defender.id])
  }
})

test('Red can withdraw to a free trench, return direct fire and send reserves around the second crossing', () => {
  const defender = unit('r1')
  const gun = unit('r3')
  const trench = named('北桥头战壕')
  const enemy = unit('b2')
  assert.equal(trench.terrain, 'trench')
  assert.ok(trench.road)
  assert.ok(targetAllowed('withdraw', defender, map, map.units, trench.at))
  assert.ok([2, 3].includes(range(gun.at, enemy.at)))
  assert.ok(observedBy(defender, state, enemy.at))
  const known = reach(redTown.at, cell => cell.road && cell.at !== bridge.at)
  assert.ok(known.has(ford.at) && known.has(blueTown.at))
  for (const side of ['blue', 'red']) {
    const own = map.units.filter(candidate => candidate.side === side)
    const visible = entries.map(cell => own.some(candidate => observedBy(candidate, state, cell.at)))
    const contacts = observation({ scenario: { ...state, visible }, side, editing: false }).units
      .filter(candidate => candidate.side !== side)
    assert.ok(contacts.length > 0 && contacts.length < map.units.length - own.length)
  }
})
