import assert from 'node:assert/strict'
import test from 'node:test'
import { defenseGaps, defensePatrol, nextGap } from './defenseGaps.ts'

const unit = (id, at, props = {}) => ({ id, at, name: id, side: 'blue', kind: 'infantry', path: null, ...props })
const state = (...units) => ({
  units,
  cells: Array.from({ length: 14 }, (_, i) => ({
    terrain: i === 10 ? 'river' : i === 11 ? 'bridge' : 'plain',
    sea: i === 12,
  })),
})
const army = { side: 'blue', mode: 'defend', members: ['a', 'b'], front: [4, 0, 2, 1, 3, 2], targets: { a: 0, b: 4 } }

test('Gaps are unique and stable within each priority, even with assignment and friendly cover together', () => {
  const s = state(unit('a', 5, { path: [0] }), unit('b', 6), unit('guard', 4), unit('c', 1, { kind: 'cavalry' }))
  const before = structuredClone({ s, army })
  const list = defenseGaps(s, army)
  assert.deepEqual(list.map(g => [g.at, g.kind]), [
    [2, '未分配'], [3, '未分配'], [0, '已分配未抵达'], [4, '友军代守'], [1, '友军代守'],
  ])
  assert.equal(list[3].guard, 'guard')
  assert.equal(list[3].assigned, 'b')
  assert.deepEqual({ s, army }, before)
})

test('Target alone is not movement and an unrelated path is not a defense assignment', () => {
  const s = state(unit('a', 6), unit('b', 7, { path: [2] }))
  const gaps = defenseGaps(s, { ...army, targets: { a: 0 }, front: [0, 2], paused: true })
  assert.deepEqual(gaps, [{ at: 0, kind: '无人赴援', assigned: 'a' }, { at: 2, kind: '未分配' }])
  assert.equal(s.units[0].path, null)
})

test('Count depends on actual friendly army infantry or cavalry, even when manually controlled', () => {
  const s = state(unit('a', 2, { kind: 'cavalry' }), unit('b', 1, { fighting: true }), unit('c', 3))
  const list = defenseGaps(s, { ...army, manual: ['a'], front: [0, 1, 2, 3, 10, 11, 12] })
  assert.deepEqual(list.map(g => [g.at, g.kind]), [[0, '未分配'], [11, '未分配'], [3, '友军代守']])
})

test('Guns, routed troops, stale targets and other sides cannot claim defense or cover', () => {
  const enemy = { side: 'red', get at() { assert.fail('Enemy position read') } }
  const s = state(unit('a', 1, { kind: 'artillery' }), unit('b', 2, { routed: true }), enemy,
    unit('c', 3, { routed: true }), unit('d', 4, { kind: 'artillery' }))
  const list = defenseGaps(s, { ...army, targets: { ...army.targets, absent: 3, c: 2 } })
  assert.deepEqual(list.map(g => g.at), [4, 0, 2, 1, 3])
  assert.ok(list.every(g => g.kind === '未分配'))
})

test('Patrol wraps, restarts after a filled gap and stops for a fully held or inactive front', () => {
  const s = state(unit('a', 6, { path: [0] }), unit('b', 7, { path: [4] }))
  const initial = defenseGaps(s, army)
  assert.equal(nextGap(initial).at, 2)
  assert.deepEqual(initial.map(g => g.at), [2, 1, 3, 4, 0])
  assert.equal(nextGap(initial, 4).at, 0)
  assert.equal(nextGap(initial, 0).at, 2)
  s.units[0].at = 2
  assert.equal(nextGap(defenseGaps(s, army), 2).at, 1)
  assert.equal(nextGap(defenseGaps(s, { ...army, front: [2] })), undefined)
  assert.deepEqual(defenseGaps(s, { ...army, mode: 'attack' }), [])
})

test('Only a matching active route lowers priority, never a transit cell, a queued stop or a suspended order', () => {
  const plan = { ...army, front: [0, 2, 4], targets: { a: 0 } }
  for (const props of [
    { path: [] }, { path: null }, { path: [0, 1] }, { path: [1], waypoints: [0] },
    { path: [0], stance: 'withdraw' }, { path: [0], regroupUntil: 80 },
  ]) {
    const gaps = defenseGaps(state(unit('a', 5, props)), plan)
    assert.deepEqual(gaps.map(g => g.at), [0, 2, 4])
    assert.equal(gaps[0].kind, '无人赴援')
  }
  const s = state(unit('a', 5, { path: [1, 0] }))
  assert.deepEqual(defenseGaps(s, plan).map(g => g.at), [2, 4, 0])
  assert.equal(defenseGaps(s, { ...plan, paused: true })[0].kind, '无人赴援')
  assert.equal(defenseGaps(s, { ...plan, manual: ['a'] })[0].kind, '未分配')
  s.units.push(unit('guard', 0))
  assert.equal(defenseGaps(s, plan).at(-1).kind, '友军代守')
})

test('Incoming artillery permits a 24-minute relief march, while direct fire by that unit halts it', () => {
  const plan = { ...army, front: [18, 17], targets: { a: 18 } }
  const mover = unit('a', 26, { fighting: true, path: [18], hp: 85, progress: 5 / 24 })
  const s = { width: 8, minute: 5, cells: Array.from({ length: 48 }, () => ({ terrain: 'plain' })), units: [mover] }
  assert.deepEqual(defenseGaps(s, plan).map(g => g.at), [17, 18])
  assert.deepEqual(defenseGaps({ ...s, battles: [{ unitId: 'b' }] }, plan).map(g => g.at), [17, 18])
  const halted = { ...s, units: [{ ...mover, progress: 0 }], battles: [{ unitId: 'a', at: 27 }] }
  assert.deepEqual(defenseGaps(halted, plan).map(g => [g.at, g.kind]), [[18, '无人赴援'], [17, '未分配']])
  const arrived = { ...s, minute: 24, units: [unit('a', 18, { hp: 64 })] }
  assert.deepEqual(defenseGaps(arrived, plan), [{ at: 17, kind: '未分配' }])
})

test('Relief follows the latest assignment and location, including duplicate names and manual overrides', () => {
  const a = unit('a', 6, { name: '前卫', path: [0] })
  const b = unit('b', 7, { name: '前卫', path: [0, 4] })
  const s = state(a, b, unit('guard', 0))
  const plan = { ...army, targets: { a: 0, b: 0 } }
  const rows = () => defensePatrol(s, plan).relief.get(0)?.map(r => [r.unit.id, r.unit.at, r.inbound])
  assert.deepEqual(rows(), [['a', 6, true], ['b', 7, false]])
  plan.manual = ['a']
  assert.deepEqual(rows(), [['b', 7, false]])
  b.path = [0]
  b.at = 5
  assert.deepEqual(rows(), [['b', 5, true]])
  plan.paused = true
  assert.deepEqual(rows(), [['b', 5, false]])
  plan.targets.b = 4
  assert.equal(rows(), undefined)
})
