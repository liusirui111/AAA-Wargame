import assert from 'node:assert/strict'
import test from 'node:test'
import { neighbors } from './geometry.ts'
import { inspectPassage, passageExit } from '../passThrough.ts'

test('借道受阻按已知原因提示，迷雾中不披露敌军位置', () => {
  const s = fixture(9, 10)
  const inspect = () => inspectPassage(s, s.units[0], 10)
  s.cells[11].terrain = 'river'
  assert.match(inspect(), /河面阻断/)
  s.cells[11].sea = true
  assert.match(inspect(), /海面/)
  s.cells[11] = { terrain: 'plain' }
  s.units.push({ at: 11, side: 'red' })
  assert.match(inspect(), /敌军/)
  s.visible = Array(81).fill(false)
  assert.deepEqual(inspect(), { at: 11, count: 1 })
  s.units.splice(1, 1)
  assert.match(inspect(), /友军已离开/)
  const edge = fixture(7, 8)
  assert.match(inspectPassage(edge, edge.units[0], 8), /地图边界/)
})

function fixture(...positions) {
  const cells = Array.from({ length: 81 }, () => ({ terrain: 'plain' }))
  const units = positions.map(at => ({ at, side: 'blue' }))
  return { width: 9, height: 9, cells, units }
}

test('Straight passage uses all six directions across even and odd rows', () => {
  for (const start of [40, 31]) {
    for (let direction = 0; direction < 6; direction++) {
      const step = at => neighbors(at, 9, 9)[direction]
      const target = step(start)
      const second = step(target)
      const s = fixture(start, target, second)
      assert.deepEqual(passageExit(s, s.units[0], target), { at: step(second), count: 2 })
    }
  }
})

test('Passage stops at the first free cell, including bridge zero', () => {
  const s = fixture(2, 1)
  s.cells[0].terrain = 'bridge'
  assert.deepEqual(passageExit(s, s.units[0], 1), { at: 0, count: 1 })
  const line = fixture(9, 10, 12)
  assert.deepEqual(passageExit(line, line.units[0], 10), { at: 11, count: 1 })
})

test('Passage cannot wrap rows, skip gaps, cross water or pass visible enemies', () => {
  for (const [start, target] of [[7, 8], [10, 9], [40, 42], [40, 40], [13, 4], [67, 76]]) {
    const s = fixture(start, target)
    assert.equal(passageExit(s, s.units[0], target), null)
  }
  const s = fixture(9, 10)
  s.cells[11].terrain = 'river'
  assert.equal(passageExit(s, s.units[0], 10), null)
  s.cells[11].terrain = 'plain'
  s.units.push({ at: 11, side: 'red' })
  assert.equal(passageExit(s, s.units[0], 10), null)
  s.units.splice(1, 1)
  assert.equal(passageExit(s, s.units[0], 10), null)
})
