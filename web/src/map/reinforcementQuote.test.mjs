import test from 'node:test'
import assert from 'node:assert/strict'
import { reinforcementQuote } from './reinforcementQuote.ts'

const state = { minute: 30, cells: [{ terrain: 'town', objective: true, owner: 'blue' }], funds: { blue: 15 } }
const unit = { side: 'blue', at: 0, hp: 80, progress: 0 }
const quote = (value, u = unit, s = state) => reinforcementQuote(s, 'blue', u, value)

test('Default fills only the affordable deficit, explicit amounts are never replaced', () => {
  assert.equal(quote().amount, 15)
  assert.equal(quote(null, { ...unit, hp: 95 }).amount, 5)
  assert.equal(quote('3').amount, 3)
  assert.equal(quote('15').amount, 15)
  for (const v of ['', '0', '-1', '1.2', '1e1', ' 2', '16', '9'.repeat(80)]) {
    assert.ok(quote(v).error)
    assert.equal(quote(v).amount, 0)
  }
  assert.ok(quote('4', unit, { ...state, funds: { blue: 3 } }).error)
  assert.ok(quote('4', { ...unit, hp: 97 }).error)
})

test('Eligibility follows town, movement, combat, recovery, side and shared funds', () => {
  for (const patch of [{ hp: 0 }, { hp: 100 }, { side: 'red' }, { routed: true }, { fighting: true },
    { regroupUntil: 31 }, { path: [1] }, { progress: 0.1 }, { stance: 'withdraw' }, { stance: 'barrage' }]) {
    assert.ok(quote('1', { ...unit, ...patch }).blocked)
  }
  assert.equal(quote('1', { ...unit, regroupUntil: 30 }).amount, 1)
  for (const patch of [{ winner: 'blue' }, { funds: {} }, { funds: { blue: 0 } },
    ...[{ terrain: 'plain' }, { owner: 'red' }, { objective: false }].map(c => ({ cells: [{ ...state.cells[0], ...c }] }))]) {
    assert.ok(quote('1', unit, { ...state, ...patch }).blocked)
  }
})
