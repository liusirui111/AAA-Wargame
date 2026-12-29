import assert from 'node:assert/strict'
import test from 'node:test'
import { defenseEstimate } from './defenseEstimate.ts'

function scenario() {
  const cells = ['bridge', 'river', 'town', 'forest', 'plain', 'hill', 'plain'].map(terrain => ({ terrain }))
  cells[4].sea = true
  const units = [
    { kind: 'infantry', at: 0 }, { kind: 'cavalry', at: 6 },
    { kind: 'artillery', at: 2 }, { kind: 'infantry', at: 5, routed: true },
  ].map((u, i) => ({ ...u, side: 'blue', id: String(i) }))
  const army = { side: 'blue', members: units.map(u => u.id), manual: ['1'] }
  return { state: { cells, units, minute: 7 }, army, line: [0, 1, 2, 3, 4, 3] }
}

test('Immediate defense recalls manual cavalry while queued defense preserves control', () => {
  const { state, army, line } = scenario()
  const before = structuredClone({ state, army, line })
  assert.deepEqual(defenseEstimate(state, army, line, false),
    { front: 3, ready: 2, gap: 1, occupied: 2, busy: 0, manualTroops: 1 })
  assert.deepEqual(defenseEstimate(state, army, line, true),
    { front: 3, ready: 1, gap: 2, occupied: 2, busy: 0, manualTroops: 1 })
  assert.deepEqual({ state, army, line }, before)
})

test('Friendly occupancy is separate from coverage and enemy data does not affect the estimate', () => {
  const { state, army, line } = scenario()
  const expected = defenseEstimate(state, army, line, true)
  state.units.push({ side: 'red', at: 3, kind: 'infantry', id: 'enemy' })
  assert.deepEqual(defenseEstimate(state, army, line, true), expected)
  state.units.at(-1).side = 'blue'
  assert.deepEqual(defenseEstimate(state, army, line, true), { ...expected, occupied: 3 })
})

test('Combat, withdrawal and active regrouping prevent reassignment; surplus never gives negative gaps', () => {
  const { state, army } = scenario()
  for (const condition of [{ fighting: true }, { stance: 'withdraw' }, { regroupUntil: 8 }]) {
    const result = defenseEstimate({ ...state, units: [{ ...state.units[0], ...condition }] }, army, [0], false)
    assert.equal(result.ready, 0)
    assert.equal(result.busy, 1)
    assert.equal(result.gap, 1)
  }
  state.units[0].regroupUntil = 7
  const result = defenseEstimate(state, army, [0], false)
  assert.equal(result.ready, 2)
  assert.equal(result.gap, 0)
})
