import { test } from 'node:test'
import assert from 'node:assert/strict'
import { recentLoss } from './replayLoss.ts'

function sample(minute, hp, units = 0, since, side = 'blue') {
  const casualties = { [side]: { hp, units } }
  Object.defineProperty(casualties, side === 'blue' ? 'red' : 'blue', {
    get() { throw Error('Enemy total accessed') },
  })
  return { minute, casualties, casualtiesSince: since }
}

const calculate = (current, ...states) => recentLoss(states.map(state => ({ state })), current, 'blue')

test('The exact 60-minute boundary includes only losses after the baseline', () => {
  const current = sample(95, 24, 2)
  const frames = [{state: sample(34, 1)}, {state: sample(35, 12, 1)}, {state: sample(90, 20, 1), gapBefore: true}]
  assert.deepEqual(recentLoss(frames, current, 'blue'), {hp: 12, units: 1, elapsed: 60, rate: 0.2})
})

test('A live snapshot between retained frames uses only the covered portion', () => {
  assert.deepEqual(calculate(sample(1082, 36, 1), sample(1021, 8), sample(1030, 10), sample(1080, 33, 1)),
    {hp: 26, units: 1, elapsed: 52, rate: 0.5})
})

test('A measured zero is distinct from missing records', () => {
  const now = sample(10, 8)
  assert.deepEqual(calculate(now, sample(0, 8), now), {hp: 0, units: 0, elapsed: 10, rate: 0})
  assert.equal(calculate(now), null)
  assert.equal(calculate(now, now), null)
  assert.equal(calculate(now, {minute: 5}), null)
  assert.equal(calculate({minute: 10}, sample(0, 0)), null)
  assert.equal(calculate(sample(100, 7), sample(39, 1)), null)
})

test('The newest sample at a shared minute is used and the current minute is not counted twice', () => {
  const now = sample(90, 9)
  assert.equal(calculate(now, sample(30, 3), sample(30, 5), now).hp, 4)
})

test('Reset, invalid totals and rewinds cannot create false deltas', () => {
  const now = sample(90, 9, 1, 30)
  for (const s of [sample(40, 8, 1, 20), sample(40, 10, 0, 30), sample(40, 8, 2, 30),
    sample(45, -1, 0, 30), sample(45, 0.5, 0, 30), sample(45, NaN, 0, 30), sample(91, 8, 0, 30)]) {
    assert.equal(calculate(now, sample(30, 1, 0, 30), s), null)
  }
  assert.equal(calculate(now, sample(30, 1), sample(47, 4, 0, 30)).elapsed, 43)
})

test('Only the selected side is read even if opposing totals exist', () => {
  const red = (m, hp) => sample(m, hp, 1, 0, 'red')
  assert.equal(recentLoss([{state: red(3, 10)}], red(48, 15), 'red').hp, 5)
})
