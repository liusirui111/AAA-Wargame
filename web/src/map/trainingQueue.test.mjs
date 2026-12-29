import assert from 'node:assert/strict'
import test from 'node:test'
import { trainingQueue } from './trainingQueue.ts'

const town = { owner: 'blue', terrain: 'town', objective: true }
const record = (at, until, readyAt = 300) => ({ at, until, readyAt, side: 'blue' })

test('Waiting for deployment keeps a slot after cooldown; deployed cooldown does not', () => {
  const state = {
    minute: 200, cells: [town, town, town],
    musters: [record(2, 230), record(1, 0), record(0, 45, 180)],
  }
  const before = structuredClone(state)
  assert.deepEqual(trainingQueue(state, 'blue').map(m => m.at), [0, 2])
  assert.deepEqual(state, before)
})

test('Training is sorted by remaining minutes and cell index on ties', () => {
  const state = { cells: [town, town], musters: [record(0, 60), record(1, 45)] }
  assert.deepEqual(trainingQueue(state, 'blue').map(m => m.at), [1, 0])
  state.musters = [record(1, 60), record(0, 60)]
  assert.deepEqual(trainingQueue(state, 'blue').map(m => m.at), [0, 1])
})

test('Enemy entries, non-objectives, non-towns and the last lost town do not occupy slots', () => {
  const state = {
    cells: [town, { ...town, owner: 'red' }, { ...town, objective: false }, { ...town, terrain: 'bridge' }],
    musters: [record(0, 45), { ...record(1, 45), side: 'red' }, record(2, 45), record(3, 45)],
  }
  assert.deepEqual(trainingQueue(state, 'red').map(m => m.at), [1])
  assert.deepEqual(trainingQueue(state, 'blue').map(m => m.at), [0])
  state.cells[0] = { ...town, owner: 'red' }
  assert.deepEqual(trainingQueue(state, 'blue'), [])
  assert.deepEqual(trainingQueue({ cells: [] }, 'blue'), [])
})
