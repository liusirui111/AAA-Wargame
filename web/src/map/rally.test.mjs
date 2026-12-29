import test from 'node:test'
import assert from 'node:assert/strict'
import { currentBatch, rallyOrder } from './rally.ts'

const batch = { side: 'blue', at: 1, until: 45, readyAt: 180 }
const state = {
  minute: 200,
  cells: [{ terrain: 'bridge' }, { terrain: 'town', objective: true, owner: 'blue' },
    { terrain: 'river' }, { terrain: 'plain', sea: true }],
  musters: [batch],
}
const draft = { batch, clear: false, point: 0 }

test('Waiting batch accepts bridge zero without reading positions or remembered contacts', () => {
  const privateState = {
    ...state,
    get units() { assert.fail('Unit positions accessed') },
    get contacts() { assert.fail('Contact memory accessed') },
  }
  assert.deepEqual(rallyOrder(privateState, 'blue', draft), {
    type: 'tactic', unitId: 'town', action: 'set-rally', target: 1, trainingUntil: 45, rallyAt: 0,
  })
})

test('Clear omits rallyAt and changing an existing point does not mutate the batch', () => {
  const assigned = Object.freeze({ ...batch, rallyAt: 0 })
  const s = { ...state, musters: [assigned] }
  const change = { ...draft, batch: assigned }
  assert.equal(rallyOrder(s, 'blue', change), null)
  assert.equal(rallyOrder(s, 'blue', { ...change, point: 1 }).rallyAt, 1)
  assert.deepEqual(rallyOrder(s, 'blue', { ...change, clear: true, point: null }), {
    type: 'tactic', unitId: 'town', action: 'clear-rally', target: 1, trainingUntil: 45,
  })
})

test('No command for invalid terrain, stale batch, changed assignment, lost town or completed game', () => {
  for (const point of [null, -1, 2, 3, 4, 0.5]) assert.equal(rallyOrder(state, 'blue', { ...draft, point }), null)
  for (const patch of [{ until: 0 }, { until: 225 }, { side: 'red' }, { rallyAt: 0 }]) {
    assert.equal(rallyOrder({ ...state, musters: [{ ...batch, ...patch }] }, 'blue', draft), null)
  }
  for (const patch of [{ owner: 'red' }, { objective: false }, { terrain: 'bridge' }]) {
    const cells = [state.cells[0], { ...state.cells[1], ...patch }]
    assert.equal(rallyOrder({ ...state, cells }, 'blue', draft), null)
  }
  assert.equal(rallyOrder({ ...state, winner: 'draw' }, 'blue', draft), null)
  assert.equal(currentBatch(state, 'red', batch), false)
})
