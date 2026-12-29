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
