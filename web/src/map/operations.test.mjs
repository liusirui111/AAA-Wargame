import { test } from 'node:test'
import assert from 'node:assert/strict'
import { supplyTrace, frontage } from './operations.ts'
import { trajectory, recentShots } from './volleys.ts'

function battlefield() {
  const cells = Array.from({ length: 20 }, () => ({ terrain: 'plain' }))
  cells[0] = { terrain: 'town', owner: 'blue', objective: true }
  for (const i of [5, 6, 7, 8, 9]) cells[i] = { terrain: 'river' }
  cells[7] = { terrain: 'bridge' }
  const units = [
    { at: 12, side: 'blue', kind: 'artillery' },
    { at: 19, side: 'red', kind: 'infantry' },
  ]
  return { width: 5, height: 4, cells, units, visible: Array(20).fill(true), minute: 4 }
}

test('Visible supply estimate respects crossings and treats unseen positions identically', () => {
  const s = battlefield(),
    [gun, enemy] = s.units
  const route = supplyTrace(s, gun)
  assert.equal(route[0], 0)
  assert.equal(route.at(-1), 12)
  assert.ok(route.includes(7))
  assert.ok(route.every((at) => s.cells[at].terrain !== 'river'))
  enemy.at = 7
  s.visible[7] = false
  assert.deepEqual(supplyTrace(s, gun), route)
  s.visible[7] = true
  assert.deepEqual(supplyTrace(s, gun), [])
  enemy.at = 19
  gun.cutOff = true
  assert.deepEqual(supplyTrace(s, gun), [])
})

test('Terrain widths in the tactical overlay match the land rules', () => {
  assert.deepEqual(frontage, { river: 0, bridge: 1, town: 2, trench: 2, forest: 2, hill: 2, plain: 3 })
})

test('Only fresh friendly fire at a still visible target can produce a trace', () => {
  const s = battlefield(),
    e = { from: 12, at: 19, minute: 5 }
  const after = {
    ...s,
    minute: 5,
    events: [e, { ...e, minute: 4 }, { from: 19, at: 12, minute: 5 }, { at: 12, minute: 5 }],
  }
  const shots = recentShots(s, after, 'blue', 100)
  assert.equal(shots.length, 1)
  assert.deepEqual([shots[0].from, shots[0].at, shots[0].gun], [12, 19, true])
  assert.deepEqual(recentShots(after, after, 'blue', 200), [])
  assert.deepEqual(recentShots(after, s, 'blue', 200), [])
  assert.deepEqual(recentShots(s, { ...after, minute: 25 }, 'blue', 200), [])
  after.visible[19] = false
  assert.deepEqual(recentShots(s, after, 'blue', 200), [])
})

test('Parabolic shots start at the muzzle and land exactly on the target', () => {
  const a = { x: 8, y: 0 },
    b = { x: 72, y: 40 }
  assert.deepEqual(trajectory(a, b, 0, 22), a)
  assert.deepEqual(trajectory(a, b, 0.5, 22), { x: 40, y: -2 })
  assert.deepEqual(trajectory(a, b, 1, 22), b)
})
