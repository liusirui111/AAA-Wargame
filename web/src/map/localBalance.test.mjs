import test from 'node:test'
import assert from 'node:assert/strict'
import { balanceReason, localBalance } from './localBalance.ts'

function sample(hp, enemy, visible = true) {
  return localBalance({ units: [{ id:'b', side:'blue', hp }, { side:'red', hp:enemy, at:0 }],
    battles: [{ unitId:'b', at:0 }, { unitId:'b', at:0 }], visible:[visible] }, 'blue').get(0)
}
test('visible strength uses only disclosed bands and counts shooters once', () => {
  assert.equal(sample(25, 26).tone, 'less')
  assert.equal(sample(26, 26).tone, 'close')
  assert.equal(sample(50, 26).tone, 'close')
  assert.equal(sample(51, 26).tone, 'more')
  assert.deepEqual(sample(51, 26), sample(51, 50))
  assert.equal(sample(25, 25).own, 25)
  assert.equal(sample(25, 25, false), undefined)
})

test('bubble and explanation use the same disclosed limits', () => {
  for (const [hp, mark, label, explanation] of [
    [23, '劣', '兵力劣势', '少 3 点'],
    [26, '≈', '僵持难判', '暂时看不出'],
    [50, '≈', '僵持难判', '暂时看不出'],
    [55, '优', '兵力优势', '多 5 点'],
  ]) {
    const reading = sample(hp, 26)
    assert.deepEqual(reading, sample(hp, 50))
    assert.equal(reading.mark, mark)
    assert.equal(reading.label, label)
    assert.equal(reading.count, 1)
    assert.ok(balanceReason(reading).includes(explanation))
  }
})

test('enemy fire, other targets, old reports and end of match do not affect the reading', () => {
  const s = {
    visible: [true, true],
    units: [
      { id:'a', side:'red', hp:15 }, { id:'b', side:'red', hp:12 },
      { id:'c', side:'red', hp:100 }, { id:'d', side:'blue', hp:25, at:0 },
    ],
    battles: [{ unitId:'a', at:0 }, { unitId:'b', at:0 }, { unitId:'c', at:1 }, { unitId:'d', at:0 }],
    events: [{ at:1, calc:'区域炮击' }],
  }
  const readings = localBalance(s, 'red')
  assert.equal(readings.size, 1)
  assert.equal(readings.get(0).own, 27)
  assert.equal(readings.get(0).count, 2)
  assert.equal(localBalance({ ...s, winner:'red' }, 'red').size, 0)
  assert.equal(localBalance({ ...s, battles:[] }, 'red').size, 0)
})
