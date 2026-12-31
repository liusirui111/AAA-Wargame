import test from 'node:test'
import assert from 'node:assert/strict'
import { nationMark } from './nationMark.ts'
import { observation } from './observation.ts'

test('Allied counters use distinct marks without guessing legacy nationalities', () => {
  const red = { side: 'red', id: 'germany-01', name: '奥军' }
  const de = nationMark({ ...red, nation: 'germany' })
  const at = nationMark({ ...red, nation: 'austria' })
  assert.equal(de.text, '德')
  assert.equal(at.text, '奥')
  assert.notEqual(de.fill, at.fill)
  assert.equal(nationMark(red), undefined)
  assert.equal(nationMark({ side: 'blue', nation: 'russia' }), undefined)
})

test('Only visible enemy markers reach the renderer', () => {
  const units = ['germany', 'austria'].map((nation, at) => ({ side: 'red', nation, at }))
  const scenario = { units, visible: [false, true], minute: 4 }
  assert.deepEqual(observation({ scenario, side: 'blue' }).units.map(nationMark).map(m => m.text), ['奥'])
  assert.deepEqual(observation({ scenario, side: 'red' }).units.map(nationMark).map(m => m.text), ['德', '奥'])
})
