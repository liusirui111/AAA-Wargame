import assert from 'node:assert/strict'
import test from 'node:test'
import { barrageRisk } from './barrageRisk.ts'

const risk = (ats, target = 12) => barrageRisk({ width: 5, height: 5,
  units: ats.map((at, i) => ({ at, side: 'blue', id: String(i) })) }, 'blue', target)

test('仅六个相邻格，覆盖奇偶行、边缘及零号格', () => {
  assert.equal(risk([6, 7, 11, 13, 16, 17, 12, 18, 8]).count, 6)
  assert.equal(risk([1, 2, 5, 7, 11, 12], 6).count, 6)
  assert.equal(risk([0, 1, 4, 5, 6], 0).count, 2)
  assert.equal(risk([0], 1).count, 1)
})

test('确认绑定己方成员及其位置，忽略敌军、远处友军和快照顺序', () => {
  const key = units => barrageRisk({ width: 5, height: 5, units }, 'blue', 12).key
  const a = { id: 'a', side: 'blue', at: 6 }
  const b = { id: 'b', side: 'blue', at: 11 }
  assert.equal(key([a,b]), key([b,a,{ ...a, at: 0 },{ ...a, at: 7, side: 'red' }]))
  assert.notEqual(key([a]), key([{ ...a, id: 'c' }]))
  assert.notEqual(key([a,b]), key([{ ...a, at: 11 },{ ...b, at: 6 }]))
})
