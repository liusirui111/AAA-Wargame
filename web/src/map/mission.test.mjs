import test from 'node:test'
import assert from 'node:assert/strict'
import { grandCampaign } from '../grand.ts'
import { neighbors } from './geometry.ts'
import { missionGoals, missionLine } from './mission.ts'

const at = (x, y) => y * 13 + x
const target = at(6, 6)

function board(n = 7) {
  const units = Array.from({ length: n }, (_, i) => ({
    id: 'b' + i,
    at: at(6 + i - Math.floor(n / 2), 10),
    side: 'blue',
    hp: 100,
  }))
  const a = { id: 1, side: 'blue', members: units.map((u) => u.id), mode: 'idle', paused: false }
  const cells = Array.from({ length: 169 }, () => ({ terrain: 'plain' }))
  cells[target].objective = true
  const s = { width: 13, height: 13, units, cells, winner: '', armies: [a] }
  return { s, a }
}

function check(s, line, goal) {
  assert.ok(line.includes(goal))
  assert.equal(line.length, new Set(line).size)
  for (const [i, cell] of line.entries()) {
    assert.notEqual(s.cells[cell].terrain, 'river')
    if (i) assert.ok(neighbors(cell, s.width, s.height).includes(line[i - 1]))
  }
}

test('styles expand across the approach and scale with troop count', () => {
  const { s, a } = board()
  for (const [style, size] of [
    ['focus', 1],
    ['balanced', 3],
    ['wide', 9],
  ]) {
    const line = missionLine(s, a, target, 'attack', style)
    check(s, line, target)
    assert.equal(line.length, size)
    assert.equal(line[Math.floor(size / 2)], target)
    assert.ok(line.every((i) => Math.floor(i / 13) === 6))
  }
  const small = board(3)
  assert.equal(missionLine(small.s, small.a, target, 'attack', 'wide').length, 5)
  a.front = [at(2, 6)]
  const flank = missionLine(s, a, target, 'attack', 'wide')
  check(s, flank, target)
  assert.equal(new Set(flank.map((i) => Math.floor(i / 13))).size, 9)
})

test('bridge assault spreads on the far bank and defence on the near bank', () => {
  const { s, a } = board()
  for (let x = 0; x < 13; x++) s.cells[at(x, 6)].terrain = 'river'
  s.cells[target].terrain = 'bridge'
  for (const mode of ['attack', 'defend']) {
    const line = missionLine(s, a, target, mode, 'wide')
    check(s, line, target)
    assert.equal(line.length, 9)
    assert.ok(line.every((i) => i === target || Math.floor(i / 13) === (mode === 'attack' ? 5 : 7)))
  }
})

test('blocked, isolated and invalid goals cannot produce orders', () => {
  const { s, a } = board()
  for (const i of neighbors(target, 13, 13)) s.cells[i].terrain = 'river'
  for (const i of [target, target + 1, -1, 169, 2.5]) {
    assert.deepEqual(missionLine(s, a, i, 'attack', 'focus'), [])
  }
  assert.deepEqual(missionGoals(s, a, 'attack'), [])
  s.units = []
  assert.deepEqual(missionLine(s, a, 0, 'defend', 'wide'), [])
})

test('recommendations favor accessible objectives and avoid friendly assignments', () => {
  const { s, a } = board()
  const rear = at(6, 10),
    front = at(6, 7),
    far = at(6, 1)
  for (const i of [rear, front]) Object.assign(s.cells[i], { objective: true, owner: 'blue' })
  Object.assign(s.cells[far], { objective: true, owner: 'red' })
  assert.deepEqual(missionGoals(s, a, 'attack'), [target, far, rear, front])
  assert.deepEqual(missionGoals(s, a, 'defend'), [front, rear, target, far])
  s.armies.push({ ...a, id: 2, mode: 'attack', offensive: [target, target + 1] })
  assert.deepEqual(missionGoals(s, a, 'attack'), [far, target, rear, front])
  assert.ok(!missionLine(s, a, target, 'attack', 'wide').includes(target + 1))
})

test('a distant crossing changes the recommendation and a map edge shortens the line', () => {
  const { s, a } = board(3)
  for (let x = 0; x < 12; x++) s.cells[at(x, 8)].terrain = 'river'
  const edge = at(0, 10)
  s.cells[edge].objective = true
  assert.deepEqual(missionGoals(s, a, 'attack'), [edge, target])
  a.front = [at(0, 12)]
  const line = missionLine(s, a, edge, 'attack', 'wide')
  check(s, line, edge)
  assert.ok(Math.abs(line.indexOf(edge) - (line.length - 1) / 2) <= 0.5)
})

test('frontline preference cannot send defenders to a remote sector', () => {
  const width = 40
  const cells = Array.from({ length: width * 8 }, () => ({ terrain: 'plain' }))
  const a = { id: 1, side: 'blue', members: ['u'] }
  const s = { cells, width, height: 8, units: [{ at: 40, side: 'blue', hp: 100, id: 'u' }] }
  for (const i of [42, 68]) Object.assign(cells[i], { objective: true, owner: 'blue' })
  Object.assign(cells[69], { objective: true, owner: 'red' })
  assert.equal(missionGoals(s, a, 'defend')[0], 42)
})

test('enemy data and visibility have no effect and inputs remain untouched', () => {
  const { s, a } = board()
  s.cells[1].objective = true
  const draft = () => [missionGoals(s, a, 'attack'), missionLine(s, a, target, 'attack', 'wide')]
  const before = draft()
  s.units.push({ side: 'red', id: 'r1', hp: 100, at: target })
  s.armies.push({ id: 2, side: 'red', mode: 'attack', offensive: [target, target + 1] })
  s.visible = s.cells.map(() => false)
  s.contacts = [{ at: target }]
  const copy = structuredClone(s)
  assert.deepEqual(draft(), before)
  assert.deepEqual(s, copy)
})

test('grand campaign supports both banks at La Ferte and every reachable objective', () => {
  const s = grandCampaign
  const a = { id: 1, side: 'blue', members: ['b7', 'b8', 'b9', 'b10', 'b11', 'b13'] }
  const bridge = s.cells.findIndex((c) => c.name === '拉费泰桥')
  assert.equal(missionGoals(s, a, 'attack')[0], bridge)
  for (const mode of ['attack', 'defend']) {
    const goals = missionGoals(s, a, mode)
    assert.equal(goals.length, s.cells.filter((c) => c.objective).length)
    for (const goal of goals) check(s, missionLine(s, a, goal, mode, 'wide'), goal)
    const line = missionLine(s, a, bridge, mode, 'balanced')
    assert.ok(line.length >= 2)
    assert.ok(line.every((i) => i === bridge || (mode === 'attack' ? i < bridge : i > bridge)))
  }
})
