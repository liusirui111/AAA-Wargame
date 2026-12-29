import test from 'node:test'
import assert from 'node:assert/strict'
import { defensePatrol, nextGap } from './defenseGaps.ts'

const unit = { id: 'a', name: '前卫', side: 'blue', kind: 'infantry', at: 5, path: [1, 0], progress: 1 }
const plan = { side: 'blue', mode: 'defend', members: ['a'], front: [0, 1, 2, 3], targets: { a: 0 } }
const state = {
  minute: 24, cells: Array.from({ length: 8 }, () => ({ terrain: 'plain' })),
  units: [unit, { ...unit, id: 'guard', at: 3, path: null }],
}
const patrol = (props = {}, army = {}, extra = {}) => defensePatrol({
  ...state, units: [{ ...unit, ...props }, state.units[1]], ...extra,
}, { ...plan, ...army })
const row = (...args) => patrol(...args).relief.get(0)?.[0]

test('Only fully paid active relief is waiting, including a bridge just cleared', () => {
  assert.equal(row().waiting, true)
  assert.equal(row({ fighting: true }).waiting, true)
  for (const progress of [undefined, 0, 5 / 24, 23 / 24, 0.9999]) {
    assert.equal(row({ progress }).waiting, false)
    assert.equal(row({ progress }).inbound, true)
  }
  const ally = { ...unit, at: 0, id: 'other' }
  assert.equal(row({}, {}, { units: [{ ...unit, path: [0], progress: 23 / 24 }, ally] }).waiting, false)
  assert.equal(row({}, {}, { units: [{ ...unit, path: [0] }, ally] }).waiting, true)
})

test('No waiting on diverted, suspended, direct fire or manual orders', () => {
  for (const props of [{ path: null }, { path: [] }, { path: [0, 2] }, { path: [1], waypoints: [0] },
    { stance: 'withdraw' }, { regroupUntil: 30 }]) assert.equal(row(props).waiting, false)
  assert.equal(row({}, { paused: true }).waiting, false)
  assert.equal(row({}, {}, { battles: [{ unitId: 'a' }] }).waiting, false)
  assert.equal(row({}, { manual: ['a'] }), undefined)
  assert.equal(row({ routed: true }), undefined)
})

test('Vacancy priority and patrol remain unchanged, enemy locations are unnecessary', () => {
  const hidden = { side: 'red', get at() { assert.fail('Enemy position read') } }
  const { gaps, relief } = patrol({}, {}, { units: [...state.units, hidden] })
  assert.deepEqual(gaps, patrol({ progress: 0.25 }).gaps)
  assert.deepEqual(gaps.map(g => g.at), [1, 2, 0, 3])
  assert.equal(nextGap(gaps, 2).at, 0)
  assert.equal(nextGap(gaps, 0).at, 3)
  assert.equal(relief.get(0)[0].waiting, true)
  assert.equal(patrol({ at: 0, path: null, progress: 0 }).gaps.some(g => g.at === 0), false)
})
