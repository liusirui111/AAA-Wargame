import test from 'node:test'
import assert from 'node:assert/strict'
import { blockedMarch, marchBlockers } from './blockedMarch.ts'

const at = (cell, side = 'blue') => ({ id: String(cell), at: cell, side })
const target = (path, units, visible, progress = 0.3) => {
  const mover = { ...at(4), path, progress }
  const state = { units: [mover, ...units], minute: 20, visible, contacts: [{ at: 0, minute: 19 }] }
  const blocker = marchBlockers(state, 'blue').get(mover)
  assert.deepEqual(blockedMarch(state, 'blue'), blocker ? [mover] : [])
  return blocker
}
const seen = [true, true, true, true, true]
const enemy = at(0, 'red')

test('A currently visible enemy in the next cell or after consecutive allies is identified even at full progress', () => {
  for (const progress of [0, 0.3, 1]) {
    assert.equal(target([0], [enemy], seen, progress), 'enemy')
    assert.equal(target([2, 1, 0, 3], [at(2), at(1), enemy], seen, progress), 'enemy')
    assert.equal(target([2, 1, 0], [at(2), at(1), at(0)], seen, progress), 'friendly')
  }
})

test('Missing visibility, stale sightings and occupied later steps do not imply enemy contact', () => {
  for (const visible of [undefined, [], [false, true, true, true, true]]) {
    assert.equal(target([0], [enemy], visible), undefined)
    assert.equal(target([2, 1, 0], [at(2), at(1), enemy], visible, 1), undefined)
  }
  assert.equal(target([2, 1, 0], [at(2), enemy], seen), undefined)
  assert.equal(target([1, 0], [enemy], seen), undefined)
  assert.equal(target([1, 0], [at(1)], seen), undefined)
})

test('Both sides use the same current visibility rules and preserve the original march order', () => {
  const first = { ...at(4, 'red'), path: [0] }
  const second = { ...at(3, 'red'), path: [2] }
  const state = { minute: 1, units: [first, at(2, 'red'), at(0), second], visible: seen }
  assert.deepEqual([...marchBlockers(state, 'red')], [[first, 'enemy'], [second, 'friendly']])
  assert.deepEqual(blockedMarch(state, 'red'), [first, second])
  assert.deepEqual(blockedMarch({ ...state, winner: 'red' }, 'red'), [])
})
