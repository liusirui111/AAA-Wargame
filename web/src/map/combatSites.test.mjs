import assert from 'node:assert/strict'
import test from 'node:test'
import { Camera } from './camera.ts'
import { center } from './geometry.ts'
import { combatRounds, combatSites, fireKind, projectCombat, roundsAt } from './combatSites.ts'

function battle() {
  return {
    minute: 64, visible: Array(100).fill(true),
    units: [{ id: 'a', side: 'blue' }, { id: 'b', side: 'blue' }, { id: 'x', side: 'red' }],
    battles: [{ unitId: 'a', at: 14 }, { unitId: 'b', at: 14 }, { unitId: 'x', at: 20 }],
    events: [],
  }
}

test('combat sites prioritize active visible fire before the first volley and hide lost targets', () => {
  const s = battle()
  const active = combatSites(s, 'blue', 0)
  assert.deepEqual(active, [{ at: 14, kind: 'active', count: 2 }])
  s.events = [{ at: 14, from: 0, minute: 60, calc: '直射' }, { at: 23, minute: 61, calc: '受击' }]
  const both = combatSites(s, 'blue', 200)
  assert.deepEqual(both.map(p => p.kind), ['active', 'hit'])
  s.visible[14] = false
  assert.deepEqual(combatSites(s, 'blue', 400, both, 64).map(p => p.at), [23])
  s.battles = []
  s.visible[14] = true
  assert.deepEqual(combatSites(s, 'blue', 500, both, 64).map(p => p.at), [23])
})

test('combat rounds stay local by minute and cell, including pinned history and visible barrage', () => {
  const s = battle()
  s.events = [
    { minute: 25, at: 0, calc: '受击' },
    { minute: 30, at: 1, from: 0, calc: '区域炮击，中心基础 8' },
    { minute: 30, at: 1, from: 2, calc: '直射' },
    { minute: 30, at: 0, calc: '本轮伤亡' },
    { minute: 30, at: 2, text: '盲炮' },
    { minute: 30, at: 3, calc: '  ' },
  ]
  const rounds = combatRounds(s)
  assert.equal(rounds.length, 3)
  const atOne = roundsAt(rounds, 1, rounds[2])
  assert.equal(atOne.length, 1)
  assert.deepEqual(atOne[0].reports.map(fireKind), ['barrage', 'direct'])
  assert.equal(fireKind(rounds[0].reports[0]), 'hit')
  assert.deepEqual(roundsAt(rounds.slice(0, 2), 0, rounds[2]).map(r => r.key), ['30/0', '25/0'])
  assert.equal(combatSites(s, 'blue', 100).find(p => p.at === 1).kind, 'barrage')
})

test('combat sites catch 32x ticks, expire on pause and renew only on new fire', () => {
  const s = battle()
  s.battles = []
  s.events = [{ minute: 33, at: 2, from: 0, calc: '区域炮击' }]
  const start = combatSites(s, 'blue', 1000, [], 32)
  assert.equal(start[0].until, 6000)
  const paused = combatSites(s, 'blue', 8000, start, 64)
  assert.ok(paused.every(p => p.until < 8000))
  s.minute += 32
  s.events.push({ minute: 75, at: 2, from: 0, calc: '直射' })
  const renewed = combatSites(s, 'blue', 8500, paused, 64)
  assert.equal(renewed[0].until, 13500)
  assert.equal(renewed[0].kind, 'direct')
  s.minute = 160
  assert.deepEqual(combatSites(s, 'blue', 9000, renewed, 96), [])
})

test('combat pins avoid units, controls and one another in dense fighting across screen sizes', () => {
  for (const width of [320, 390, 1280]) {
    const cam = new Camera()
    cam.resize(width, 600, 96, 64)
    const sites = Array.from({ length: 16 }, (_, i) => ({ at: (30 + Math.floor(i / 4)) * 96 + 45 + i % 4, kind: 'active', count: 1 }))
    const boxes = sites.map(p => ({ ...cam.cell(p.at), w: 14, h: 12 }))
    boxes.push({ x: width / 2, y: 240, w: 130, h: 35 })
    const pins = projectCombat(cam, sites, [...boxes])
    assert.equal(pins.length, sites.length)
    for (const p of pins) {
      assert.ok(p.x >= p.size / 2 && p.x <= width - p.size / 2)
      assert.ok(p.y >= p.size / 2 && p.y <= cam.height - p.size / 2)
      assert.ok(boxes.every(b => Math.abs(b.x - p.x) >= (b.w + p.size) / 2 || Math.abs(b.y - p.y) >= (b.h + p.size) / 2))
      boxes.push({ ...p, w: p.size, h: p.size })
    }
  }
})

test('combat pins follow camera pan and zoom and vanish off screen', () => {
  const cam = new Camera()
  cam.resize(1024, 640, 96, 64)
  const sites = [{ at: 32 * 96 + 48, kind: 'active', count: 1 }]
  const [first] = projectCombat(cam, sites, [])
  cam.zoom(6)
  cam.centerOn(center(sites[0].at, 96))
  const [second] = projectCombat(cam, sites, [])
  assert.ok(second.size > first.size)
  cam.pan(100, 40)
  const [moved] = projectCombat(cam, sites, [])
  assert.equal(moved.x - second.x, 100)
  assert.equal(moved.y - second.y, 40)
  cam.pan(800, 10)
  assert.deepEqual(projectCombat(cam, sites, []), [])
})
