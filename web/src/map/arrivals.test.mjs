import assert from 'node:assert/strict'
import test from 'node:test'
import { arrivals } from './arrivals.ts'

const snapshot = (before, ids, minute) => arrivals(before,
  [...ids].map(id => ({ id, side: id === 'x' ? 'red' : 'blue' })), 'blue', minute)

test('开局、敌军出现和重复快照不新增提醒', () => {
  const start = snapshot(null, 'ab', 50)
  assert.deepEqual(start.pending, [])
  const next = snapshot(start, 'abx', 51)
  assert.deepEqual(next.pending, [])
  const pair = snapshot(next, 'abcde', 90)
  assert.deepEqual(snapshot(pair, 'acbde', 90).pending, ['c', 'd', 'e'])
})
test('已读和阵亡部队移出队列，读入更早的局面清空提醒', () => {
  const pair = snapshot(snapshot(null, 'a', 0), 'abcd', 90)
  const next = snapshot({ ...pair, pending: pair.pending.slice(1) }, 'abde', 91)
  assert.deepEqual(next.pending, ['d', 'e'])
  assert.deepEqual(snapshot(next, 'az', 0).pending, [])
})
