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

test('all 32 distinct reports stay clickable when the packed front reaches a small viewport corner', () => {
  for (const [width, height, shiftX, shiftY, tools, mini, pause] of [
    [320, 261, 120, -68, [6, 180.5625, 180, 74], [192, 131.140625, 122, 123.421875], [182.234375, 8, 128.765625, 28]],
    [375, 327, 142, -98, [6, 246.890625, 229.5, 74], [241.5, 194.28125, 127.5, 126.609375], [237.234375, 8, 128.765625, 28]],
  ]) {
    const cam = new Camera()
    cam.resize(width, height, 48, 32)
    cam.pan(shiftX, shiftY)
    const sites = []
    const boxes = [tools, mini, pause].map(([x, y, w, h]) => ({ x: x + w / 2, y: y + h / 2, w, h }))
    for (let row = 12; row < 20; row++) for (let col = 20; col < 28; col++) {
      const at = row * 48 + col
      boxes.push({ ...cam.cell(at), w: 9, h: 7 })
      if (row % 2 === 0) sites.push({ at, kind: 'active', count: 1 })
    }
    const pins = projectCombat(cam, sites, boxes.slice())
    assert.deepEqual(pins.map(p => p.at), sites.map(p => p.at))
    assert.deepEqual(projectCombat(cam, sites, boxes.slice()), pins)
    for (const p of pins) {
      const margin = p.size / 2 + 2
      assert.ok(p.x >= margin && p.x <= width - margin)
      assert.ok(p.y >= margin && p.y <= height - margin)
      assert.ok(boxes.every(b => Math.abs(b.x - p.x) >= b.w / 2 + margin || Math.abs(b.y - p.y) >= b.h / 2 + margin))
      const a = cam.cell(p.at)
      assert.ok(Math.abs(Math.hypot(p.x + p.dx - a.x, p.y + p.dy - a.y) - cam.spacing * 0.38) < 1)
      boxes.push({ ...p, w: p.size, h: p.size })
    }
  }
})

test('the first free near point wins and a fully covered viewport never produces a blocked button', () => {
  const cam = { width: 360, height: 260, spacing: 20, cell: () => ({ x: 180, y: 130 }) }
  const site = { at: 0, kind: 'active', count: 1 }
  const [near] = projectCombat(cam, [site], [])
  assert.deepEqual([near.x, near.y], [180, 110])
  assert.deepEqual(projectCombat(cam, [site], [{ x: 180, y: 130, w: 360, h: 260 }]), [])
})

test('finds an exact slot between controls outside the near rings even on a very large map', () => {
  const cam = { width: 8192, height: 4320, spacing: 20, cell: () => ({ x: 80, y: 100 }) }
  const site = { at: 1, kind: 'active', count: 1 }
  const controls = [
    { x: 2000, y: 2160, w: 4000, h: 4320 },
    { x: 6107, y: 2160, w: 4170, h: 4320 },
    { x: 4011, y: 500, w: 22, h: 1000 },
    { x: 4011, y: 2671, w: 22, h: 3298 },
  ]
  const [p] = projectCombat(cam, [site], controls)
  assert.deepEqual([p.x, p.y], [4011, 1011])
})
