import assert from 'node:assert/strict'
import test from 'node:test'
import { marchEstimate, marchMinutes } from '../march.ts'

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
