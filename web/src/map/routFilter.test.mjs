import test from 'node:test'
import assert from 'node:assert/strict'
import { conditions, unitList } from './unitList.ts'

const trapped = '溃退受困'
const unit = (id, patch = {}) => ({ id, side: 'blue', kind: 'infantry', routed: true, at: 7, hp: 48, ...patch })
const state = { minute: 25, winner: '' }
const list = (pool, { kind = '', rank = '', condition = trapped, side = 'blue', snapshot = state } = {}) =>
  unitList(pool, kind, condition, rank, () => undefined, snapshot, side).map(u => u.id)

test('溃退受困单列，原溃退筛选仍包括正在跨格的部队', () => {
  assert.equal(conditions.filter(item => item === trapped).length, 1)
  assert.equal(conditions[conditions.indexOf('溃退') + 1], trapped)
  const pool = [
    unit('waiting'), unit('empty', { path: [] }),
    unit('moving', { path: [6, 5], routTo: 5, progress: 0.6 }),
    unit('newLeg', { path: [0], routTo: 0, progress: 0 }),
    unit('targetOnly', { path: [], routTo: 0 }),
    unit('pathOnly', { path: [8] }),
  ]
  assert.deepEqual(list(pool), ['waiting', 'empty'])
  assert.deepEqual(list(pool, { condition: '溃退' }), pool.map(u => u.id))
  assert.deepEqual(list(pool, { condition: '行军' }), [])
})

test('无路等待只按当前快照判断，重新找到路线或进城重整后移除', () => {
  const waiting = unit('one')
  const moving = { ...waiting, path: [6, 0], routTo: 0 }
  const arrived = { ...waiting, at: 0, routed: false, regroupUntil: 55 }
  for (const [u, expected] of [[moving, 0], [waiting, 1], [moving, 0], [arrived, 0]]) {
    assert.equal(list([u]).length, expected)
  }
})

test('只看本方，断供或主动撤离不等同受困，遭火力打击也可能暂时无路', () => {
  const pool = [
    unit('fire', { fighting: true }), unit('cut', { cutOff: true }),
    unit('supply', { routed: false, cutOff: true }),
    unit('withdraw', { routed: false, stance: 'withdraw' }),
    unit('enemy', { side: 'red' }),
  ]
  const snapshot = { ...state, get cells() { throw Error('Unexpected map access') },
    get units() { throw Error('Unexpected unit lookup') }, get contacts() { throw Error('Unexpected contact lookup') } }
  assert.deepEqual(list(pool, { snapshot }), ['fire', 'cut'])
  assert.deepEqual(list(pool, { snapshot, side: 'red' }), ['enemy'])
  assert.deepEqual(list(pool, { snapshot: { ...state, winner: 'draw' } }), [])
})

test('受困人数按战区和兵种取交集，沿用原排序且不改变快照', () => {
  const local = Object.freeze([unit('a'), unit('b', { hp: 9 }), unit('c', { kind: 'artillery' }),
    unit('d', { path: [4], routTo: 4 }), unit('e')])
  const all = [...local, unit('outside')]
  assert.equal(list(all).length, 5)
  assert.equal(list(local).length, 4)
  assert.deepEqual(list(local, { kind: 'infantry', rank: '兵力最低' }), ['b', 'a', 'e'])
  assert.deepEqual(list(local, { kind: 'infantry' }), ['a', 'b', 'e'])
  assert.deepEqual(list(local, { kind: 'cavalry' }), [])
})
