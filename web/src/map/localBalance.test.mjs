import test from 'node:test'
import assert from 'node:assert/strict'
import { localBalance } from './localBalance.ts'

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
