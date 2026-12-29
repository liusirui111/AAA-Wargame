import assert from 'node:assert/strict'
import test from 'node:test'
import { manualPatrol } from './manualPatrol.ts'

const army = { id: 1, side: 'blue', paused: true, members: ['a', 'b', 'c', 'd'], manual: ['d', 'a', 'c'] }
const own = ['c', 'b', 'a', 'd', 'e'].map((id, at) => ({ id, at, side: 'blue' }))

test('Paused army uses membership order, wraps around and keeps the original plan', () => {
  const initial = structuredClone({ army, own })
  let after
  for (const id of ['a', 'c', 'd', 'a']) {
    const { count, next } = manualPatrol(army, own, after)
    assert.equal(count, 3)
    assert.equal(next.id, id)
    after = next.id
  }
  assert.deepEqual({ army, own }, initial)
})

test('Returned member, moving member, last member and cleared roster use live data', () => {
  const remaining = { ...army, manual: ['a', 'd'] }
  const moved = own.map(u => u.id === 'd' ? { ...u, at: 44 } : u)
  assert.deepEqual(manualPatrol(remaining, moved, 'c'), { count: 2, next: moved[3] })
  assert.deepEqual(manualPatrol({ ...army, manual: ['c'] }, own, 'c'), { count: 1, next: own[0] })
  assert.equal(manualPatrol({ ...army, manual: [] }, own), undefined)
  assert.equal(manualPatrol({ ...army, manual: undefined }, own), undefined)
})

test('Foreign, missing and repeated entries do not inflate the count or redirect selection', () => {
  const mixed = { ...army, members: ['x', 'a', 'a', 'd'], manual: ['x', 'a', 'a', 'd', 'e'] }
  const units = [...own.filter(u => u.id !== 'd'), { id: 'x', side: 'red', at: 45 }]
  assert.deepEqual(manualPatrol(mixed, units, 'gone'), { count: 1, next: own[2] })
})
