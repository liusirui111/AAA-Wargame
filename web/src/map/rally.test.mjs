import test from 'node:test'
import assert from 'node:assert/strict'
import { currentBatch, rallyOrder, sharedRallyCount } from './rally.ts'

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
    expectedReadyAt: 180, expectedRallyAt: -1,
  })
})

test('Clear omits rallyAt and changing an existing point does not mutate the batch', () => {
  const assigned = Object.freeze({ ...batch, rallyAt: 0 })
  const s = { ...state, musters: [assigned] }
  const change = { ...draft, batch: assigned }
  assert.equal(rallyOrder(s, 'blue', change), null)
  assert.deepEqual(rallyOrder(s, 'blue', { ...change, point: 1 }), {
    type: 'tactic', unitId: 'town', action: 'set-rally', target: 1, trainingUntil: 45, rallyAt: 1,
    expectedReadyAt: 180, expectedRallyAt: 0,
  })
  assert.deepEqual(rallyOrder(s, 'blue', { ...change, clear: true, point: null }), {
    type: 'tactic', unitId: 'town', action: 'clear-rally', target: 1, trainingUntil: 45,
    expectedReadyAt: 180, expectedRallyAt: 0,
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

test('Same training deadline cannot transfer old set or clear to a new batch or a changed rally', () => {
  const old = Object.freeze({ ...batch, rallyAt: 0 })
  for (const current of [{ ...old, readyAt: 181 }, { ...old, rallyAt: 1 }, batch]) {
    const next = { ...state, musters: [current] }
    for (const clear of [false, true]) {
      assert.equal(rallyOrder(next, 'blue', {batch:old, clear, point:1}), null)
    }
  }
  for (const patch of [{ readyAt: 0 }, { readyAt: null }, { readyAt: 1.5 }, { readyAt: undefined },
    { rallyAt: null }, { rallyAt: -1 }, { rallyAt: 50 }]) {
    const invalid = { ...batch, ...patch }
    assert.equal(currentBatch({ ...state, musters: [invalid] }, 'blue', invalid), false)
  }
})

test('Shared rally uses only other live friendly training records including blocked deployments', () => {
  const own = { ...batch, at: 4, rallyAt: 0 }
  const s = { ...state, cells: [...state.cells, state.cells[1]], musters: [batch, own],
    get units() { assert.fail('Unexpected unit lookup') },
    get contacts() { assert.fail('Unexpected intelligence lookup') } }
  const order = rallyOrder(s, 'blue', draft)
  assert.equal(sharedRallyCount(s, 'blue', order), 1)
  assert.equal(sharedRallyCount(s, 'blue', null), 0)
  assert.equal(sharedRallyCount(s, 'blue', { ...order, action: 'clear-rally' }), 0)
  assert.equal(sharedRallyCount(s, 'blue', { type: 'army', action: 'preview-waypoints', target: 0 }), 0)
  for (const patch of [{ side: 'red' }, { at: 1 }, { until: 0 }, { rallyAt: 1 }, { rallyAt: undefined }]) {
    s.musters = [batch, { ...own, ...patch }]
    assert.equal(sharedRallyCount(s, 'blue', order), 0)
  }
  s.musters = [batch, own]
  s.cells[4] = { ...s.cells[4], owner: 'red' }
  assert.equal(sharedRallyCount(s, 'blue', order), 0)
})
