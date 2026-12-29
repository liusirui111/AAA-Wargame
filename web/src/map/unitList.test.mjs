import test from 'node:test'
import assert from 'node:assert/strict'
import { unitList } from './unitList.ts'

const units = [
  { id: 'a', kind: 'artillery', hp: 35, supply: 90, morale: 10, cutOff: true },
  { id: 'b', kind: 'artillery', hp: 60, supply: 20, morale: 60, autoBarrage: true, fighting: true },
  { id: 'c', kind: 'cavalry', hp: 90, supply: 10, morale: 40 },
  { id: 'd', kind: 'cavalry', hp: 20, supply: 20, morale: 30, routed: true, path: [1] },
]
const owner = id => id === 'a' ? { manual: ['a'] } : undefined
const list = (condition, kind = '', rank = '', pool = units) =>
  unitList(pool, kind, condition, rank, owner).map(u => u.id).join('')

test('兵种状态和战区取交集', () => {
  assert.equal(list('未编组', 'cavalry'), 'cd')
  assert.equal(list('独立待命', 'cavalry'), 'c')
  assert.equal(list('独立待命', 'cavalry', '', units.slice(0, 2)), '')
  assert.equal(list('手动接管'), 'a')
  assert.equal(list('自动炮击已关'), 'a')
  assert.equal(list('交战'), 'b')
})
test('溃退与正常行军分开，重伤含临界值', () => {
  assert.equal(list('行军'), '')
  assert.equal(list('溃退'), 'd')
  assert.equal(list('兵力≤35%'), 'ad')
  assert.equal(list('断供'), 'a')
})
test('同值保持原序且不改动快照', () => {
  assert.equal(list('', '', '补给最低'), 'cbda')
  assert.equal(list('', '', '兵力最低'), 'dabc')
  assert.equal(list('', '', '士气最低'), 'adcb')
  assert.equal(list('全部状态'), 'abcd')
})

test('可补员仅从战区内筛选指定兵种，不消费共享军费', () => {
  const state = { minute: 1, cells: [{ terrain: 'town', owner: 'blue', objective: true }], funds: { blue: 2 } }
  const pool = units.map(u => ({ ...u, side: 'blue', at: 0, progress: 0 }))
  const available = (sector, kind) => unitList(sector, kind, '可补员', '', owner, state, 'blue').map(u => u.id)
  assert.deepEqual(available(pool, ''), ['a', 'c'])
  assert.deepEqual(available(pool, 'cavalry'), ['c'])
  assert.deepEqual(available(pool.slice(0, 2), 'cavalry'), [])
  assert.equal(state.funds.blue, 2)
  state.funds.blue = 0
  assert.deepEqual(available(pool, ''), [])
})

test('低补给排除断供、敌军和补给达到三十的部队，按战区兵种与排序组合', () => {
  const pool = [29, 30, 0, 4, 3, 12, 1].map((supply, i) => ({
    id: String(i), supply, at: i, side: i === 4 ? 'red' : 'blue',
    kind: i === 5 ? 'infantry' : 'cavalry', cutOff: i === 3, morale: 10 + i,
  }))
  const low = (kind, rank, sector = pool) =>
    unitList(sector, kind, '低补给', rank, owner, {}, 'blue').map(u => u.id)
  assert.deepEqual(low('', ''), ['0', '2', '5', '6'])
  const north = pool.filter(u => u.at < 6)
  assert.deepEqual(low('cavalry', '补给最低', north), ['2', '0'])
  assert.deepEqual(low('cavalry', '士气最低', north), ['0', '2'])
  assert.deepEqual(unitList(north, '', '断供', '', owner, {}, 'blue').map(u => u.id), ['3'])
  pool[0].supply = 30
  pool[2].cutOff = true
  pool[1].supply = 29
  assert.deepEqual(low('cavalry', '', north), ['1'])
})
