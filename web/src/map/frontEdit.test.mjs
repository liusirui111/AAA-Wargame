import assert from 'node:assert/strict'
import test from 'node:test'
import { frontChoices, sameFront } from './frontEdit.ts'

const map = (width, height) => ({
  width, height, cells: Array.from({ length: width * height }, () => ({ terrain: 'plain' })),
})

test('First and last endpoints respect odd rows and preserve the complete original line', () => {
  const s = map(5, 5)
  const base = Object.freeze([6, 7, 12])
  const first = frontChoices(s, base, 'first')
  const last = frontChoices(s, base, 'last')
  assert.deepEqual(first.directions.map(d => d.at), [7, 12, 11, 5, 1, 2])
  assert.deepEqual(last.directions.map(d => d.at), [13, 17, 16, 11, 6, 7])
  assert.deepEqual(first.directions[3].line, [5, 6, 7, 12])
  assert.deepEqual(last.directions[0].line, [6, 7, 12, 13])
  assert.deepEqual(first.short, [7, 12])
  assert.deepEqual(last.short, [6, 7])
  assert.equal(first.directions[1].line, null)
})

test('Cell zero and bridges are legal; water, duplicate cells and empty defense are forbidden', () => {
  const s = map(4, 3)
  s.cells[0].terrain = 'bridge'
  s.cells[2].terrain = 'river'
  s.cells[4].sea = true
  const { directions, short } = frontChoices(s, [1], 'first')
  assert.deepEqual(directions.filter(d => d.line).map(d => d.at), [5, 0])
  assert.equal(short, null)
  assert.equal(frontChoices(s, [1, 2], 'first').short, null)
  assert.deepEqual(frontChoices(s, [1, 2], 'last').short, [1])
  s.cells[3].terrain = 'river'
  assert.equal(frontChoices(s, [1, 2, 3], 'first').short, null)
  assert.deepEqual(frontChoices(s, [1, 2, 3], 'last').short, [1, 2])
  assert.deepEqual(frontChoices(s, [0], 'first').directions.map(d => [d.direction, d.at]),
    [['东', 1], ['东南', 4], ['西南', -1], ['西', -1], ['西北', -1], ['东北', -1]])
  for (const base of [[], [0, 1, 0]]) {
    assert.deepEqual(frontChoices(s, base, 'first').directions, [])
  }
})

test('At the 96 cell limit the line can only be shortened', () => {
  const s = map(96, 2)
  const base = Array.from({ length: 96 }, (_, i) => i)
  const choices = frontChoices(s, base, 'last')
  assert.ok(choices.directions.every(d => !d.line))
  assert.equal(choices.short.length, 95)
})

test('Changes to the middle, order or mode invalidate the draft while pausing does not', () => {
  const base = [0, 1, 2]
  const army = { mode: 'defend', front: [...base], paused: true }
  assert.ok(sameFront(army, base))
  assert.equal(sameFront({ ...army, front: [0, 5, 2] }, base), false)
  assert.equal(sameFront({ ...army, front: [2, 1, 0] }, base), false)
  assert.equal(sameFront({ ...army, mode: 'attack' }, base), false)
})
