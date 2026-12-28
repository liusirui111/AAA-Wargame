import assert from 'node:assert/strict'
import test from 'node:test'
import { checkMap } from './editor/model.ts'
import { grandCampaign as map } from './grand.ts'
import { neighbors } from './map/geometry.ts'

const sides = ['blue', 'red']
const at = (column, row) => (row - 1) * map.width + column - 1
const named = name => map.cells.findIndex(cell => cell.name === name)
const count = predicate => map.cells.filter(predicate).length
const land = index => map.cells[index].terrain !== 'river'
const water = index => ['river', 'bridge'].includes(map.cells[index].terrain)

function reach(starts, canEnter) {
  const seen = new Set(starts)
  for (const current of seen) {
    for (const next of neighbors(current, map.width, map.height)) {
      if (next !== -1 && canEnter(next)) seen.add(next)
    }
  }
  return seen
}

function distance(a, b) {
  const rowA = Math.floor(a / map.width)
  const rowB = Math.floor(b / map.width)
  const dr = rowA - rowB
  const dq = a % map.width - b % map.width - Math.floor(rowA / 2) + Math.floor(rowB / 2)
  return Math.max(Math.abs(dq), Math.abs(dr), Math.abs(dq + dr))
}

test('Grand campaign is a legal 84 by 54 scenario with 19 objectives and owned recruiting towns', () => {
  assert.equal(map.name, '马恩河大会战')
  assert.deepEqual([map.width, map.height, map.cells.length], [84, 54, 4536])
  const clean = checkMap(JSON.parse(JSON.stringify(map)))
  assert.ok('scenario' in clean, 'Grand campaign must pass editor validation')
  assert.deepEqual(clean.scenario.units, map.units)
  assert.equal(count(cell => cell.objective), 19)
  assert.equal(count(cell => cell.objective && cell.owner === ''), 7)
  assert.equal(count(cell => cell.objective && cell.owner === '' && cell.terrain === 'town'), 4)
  for (const side of sides) {
    const towns = map.cells.filter(cell => cell.terrain === 'town' && cell.objective && cell.owner === side)
    assert.equal(towns.length, 6)
    assert.ok(towns.filter(cell => !map.units.some(unit => map.cells[unit.at] === cell)).length >= 3,
      'Each side must have at least three unoccupied recruiting towns')
    const units = map.units.filter(unit => unit.side === side)
    assert.equal(units.length, 26)
    assert.deepEqual(new Set(units.map(unit => unit.kind)), new Set(['infantry', 'cavalry', 'artillery']))
    for (const unit of units) {
      assert.deepEqual([unit.hp, unit.morale, unit.supply], [100, 100, 100])
      assert.deepEqual([unit.path, unit.progress, unit.fighting], [null, 0, false])
      const cell = map.cells[unit.at]
      if (cell.objective) assert.equal(cell.owner, side)
    }
  }
})

test('All land, all roads and all four rivers form connected networks', () => {
  assert.equal(reach([map.units[0].at], land).size, count(cell => cell.terrain !== 'river'))
  assert.equal(reach([named('库洛米耶')], index => !!map.cells[index].road).size, count(cell => cell.road))
  assert.equal(reach([at(1, 33)], water).size, count(cell => ['river', 'bridge'].includes(cell.terrain)))
  for (const point of [at(84, 23), at(30, 1), at(60, 54), named('小莫兰河')]) assert.ok(water(point))
  assert.ok(map.cells.every(cell => cell.terrain !== 'river' || !cell.road && !cell.objective))
})

test('Both armies start supplied even when enemy units block their occupied cells', () => {
  for (const side of sides) {
    const enemies = new Set(map.units.filter(unit => unit.side !== side).map(unit => unit.at))
    const sources = map.cells.flatMap((cell, index) => cell.objective && cell.owner === side ? [index] : [])
    const supplied = reach(sources, index => land(index) && !enemies.has(index))
    for (const unit of map.units.filter(unit => unit.side === side)) assert.ok(supplied.has(unit.at), unit.id)
  }
})

test('Five fronts are in range and both central bridgeheads start with infantry and scouts', () => {
  const fronts = ['埃特雷皮伊', '拉费泰桥', '蒂耶里堡桥', '多尔芒桥', '蒙米拉伊']
  for (const name of fronts) {
    const objective = named(name)
    assert.equal(map.cells[objective].owner, '')
    assert.ok(!map.units.some(unit => unit.at === objective))
    for (const side of sides) {
      assert.ok(map.units.some(unit => unit.side === side && unit.kind !== 'artillery' &&
        distance(unit.at, objective) <= 3), 'No forward unit at ' + name + ' for ' + side)
    }
  }
  const bridge = named('拉费泰桥')
  assert.equal(map.cells[bridge].terrain, 'bridge')
  for (const side of sides) {
    const group = map.units.filter(unit => unit.side === side && distance(unit.at, bridge) <= 3)
    const vanguard = group.find(unit => unit.kind === 'infantry' && distance(unit.at, bridge) === 1)
    const cavalry = group.find(unit => unit.kind === 'cavalry')
    assert.ok(vanguard && cavalry && group.length >= 3)
    assert.ok(group.some(unit => unit !== cavalry && distance(unit.at, cavalry.at) <= 2))
  }
})

test('Opening scouting can see the central bridge and local opposition while rear units are outside army vision', () => {
  const radius = { infantry: 2, cavalry: 3, artillery: 1 }
  const bridge = named('拉费泰桥')
  for (const side of sides) {
    const units = map.units.filter(unit => unit.side === side)
    const enemy = map.units.filter(unit => unit.side !== side)
    const sees = (unit, target) => {
      const bonus = map.cells[unit.at].terrain === 'hill' ? 1 : 0
      const concealment = ['forest', 'trench'].includes(map.cells[target].terrain) ? 1 : 0
      return distance(unit.at, target) <= Math.max(1, radius[unit.kind] + bonus - concealment)
    }
    const nearBridge = units.filter(unit => distance(unit.at, bridge) <= 3)
    assert.ok(nearBridge.some(unit => sees(unit, bridge)))
    assert.ok(enemy.some(foe => distance(foe.at, bridge) <= 3 &&
      nearBridge.some(unit => sees(unit, foe.at))))
    assert.ok(enemy.some(foe => map.cells[foe.at].owner === foe.side &&
      units.every(unit => !sees(unit, foe.at))))
  }
})
