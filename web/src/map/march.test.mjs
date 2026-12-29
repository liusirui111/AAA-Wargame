import assert from 'node:assert/strict'
import test from 'node:test'
import { marchEstimate, marchLanding, marchMinutes } from '../march.ts'

test('friendly passage lands on the first empty cell including index zero', () => {
  const cells = [{ terrain: 'forest' }, { terrain: 'hill' }, { road: true }, { road: true }, { terrain: 'plain' }]
  const unit = { side: 'blue', kind: 'infantry', at: 3, path: [2, 1, 0, 4], progress: 0 }
  const allies = [1, 2].map(at => ({ side: 'blue', at }))
  const landing = marchLanding(unit, allies)
  assert.deepEqual(landing, { count: 2, at: 0 })
  const halfway = marchEstimate(cells, { ...unit, progress: 0.5 }, landing.count)
  assert.equal(halfway.remaining, 50)
  assert.equal(halfway.total, 74)
  assert.deepEqual(marchEstimate(cells, { ...unit, progress: 0.37 }, landing.count), {
    terrain: 'forest', road: false, duration: 100, remaining: 63, total: 87,
  })
  assert.equal(marchLanding(unit, []), undefined)
  assert.deepEqual(marchLanding(unit, [...allies, { side: 'red', at: 0 }]), { count: 2 })
  assert.deepEqual(marchLanding({ ...unit, path: [2, 1] }, allies), { count: 2 })
})

for (const [kind, open, road, rough, hill] of [
  ['infantry', 24, 16, 36, 48],
  ['cavalry', 14, 9, 28, 35],
  ['artillery', 30, 12, 60, 75],
]) {
  test(kind + ' terrain, continuous roads and partial segment', () => {
    for (const [terrain, expected] of Object.entries({
      plain: open, town: open, bridge: open, trench: rough, forest: rough, hill,
    })) {
      assert.equal(marchMinutes(kind, { terrain, road: true }, { road: false }), expected)
      assert.equal(marchMinutes(kind, { terrain }, { road: true }), expected)
      assert.equal(marchMinutes(kind, { terrain, road: true }, { road: true }), road)
    }
    const cells = [{ terrain: 'hill', road: true }, { terrain: 'bridge', road: true }, { terrain: 'forest' }]
    const unit = { kind, at: 1, path: [0, 2], progress: 3 / road }
    assert.deepEqual(marchEstimate(cells, unit), {
      terrain: 'hill', duration: road, road: true, remaining: road - 3, total: road - 3 + rough,
    })
    assert.equal(marchEstimate(cells, { ...unit, path: null }).duration, open)
  })
}
