import assert from 'node:assert/strict'
import test from 'node:test'
import { easternFront as map } from '../east.ts'
import { campaigns } from '../campaigns.ts'
import { grandCampaign } from '../grand.ts'
import { begin, change, checkMap, paint, readiness, victoryOverview } from '../editor/model.ts'
import {
  afterCapture, factionFor, forecastCapture, goalSummary, resolveSettlement, sectorFor, sectorsFor, situation,
} from '../victory.ts'
import { neighbors } from './geometry.ts'

const sides = ['blue', 'red']
const kinds = ['artillery', 'cavalry', 'infantry']
const headquarters = {
  blue: ['华沙', '科夫诺', '罗夫诺'],
  red: ['克拉科夫', '柯尼斯堡', '波森'],
}
const opening = situation(map)

function named(name) {
  const at = map.cells.findIndex(cell => cell.name === name)
  assert.ok(at >= 0, 'Missing landmark: ' + name)
  return at
}

function cityOn(board, name) {
  const city = board.cities.find(item => item.name === name)
  assert.ok(city, 'Missing objective: ' + name)
  return city
}

function reach(starts, canEnter) {
  const reached = new Set(starts.filter(canEnter))
  for (const at of reached) {
    for (const next of neighbors(at, map.width, map.height)) {
      if (next >= 0 && canEnter(next)) reached.add(next)
    }
  }
  return reached
}

function isLand(at) {
  return map.cells[at].terrain !== 'river'
}

function applyCapture(board, city, side) {
  // 模拟服务器公开格子易手后的快照，只改变控制方，保留中枢原归属。
  board.cells[city.at] = { ...board.cells[city.at], owner: side }
  return situation(board)
}

test('East opens on a 96 by 64 board with balanced deployments and reserves in every sector', () => {
  assert.equal(map.name, '东线战争')
  assert.equal(map.theater, 'east')
  assert.deepEqual([map.width, map.height, map.cells.length], [96, 64, 6144])
  assert.deepEqual(sectorsFor(map), ['北线', '中线', '南线'])
  assert.deepEqual(factionFor(map), { blue: '俄军', red: '德奥联军' })
  assert.equal(map.units.length, 60)
  const occupied = new Set(map.units.map(unit => unit.at))
  assert.equal(occupied.size, 60, 'Starting pieces must never share a hex')
  assert.equal(new Set(map.units.map(unit => unit.id)).size, 60)

  for (const side of sides) {
    const units = map.units.filter(unit => unit.side === side)
    assert.equal(units.length, 30)
    const towns = opening.cities.filter(cell => cell.owner === side && cell.terrain === 'town')
    for (const sector of [0, 1, 2]) {
      const formation = units.filter(unit => sectorFor(map, unit.at) === sector)
      assert.equal(formation.length, 10, side + ' sector ' + sector)
      assert.deepEqual([...new Set(formation.map(unit => unit.kind))].sort(), kinds)
      assert.ok(towns.some(town => !occupied.has(town.at) && sectorFor(map, town.at) === sector),
        'No vacant recruiting town for ' + side + ' sector ' + sector)
    }
    for (const unit of units) {
      assert.ok(Number.isInteger(unit.at) && unit.at >= 0 && unit.at < map.cells.length, unit.id)
      assert.ok(isLand(unit.at), unit.id + ' starts in water')
      assert.deepEqual([unit.hp, unit.morale, unit.supply, unit.path, unit.progress, unit.fighting],
        [100, 100, 100, null, 0, false])
      if (map.cells[unit.at].objective) assert.equal(map.cells[unit.at].owner, side)
    }
  }
})

test('East has fifteen scoring towns and three named strategic headquarters per side', () => {
  assert.equal(map.victoryTarget, 70)
  assert.equal(opening.total, 100)
  assert.deepEqual(opening.score, { blue: 50, red: 50 })
  assert.deepEqual(opening.falls, { blue: 0, red: 0 })
  assert.equal(opening.cities.length, 30)
  assert.deepEqual(victoryOverview(map), {
    total: 100, scores: { blue: 50, red: 50 },
    headquarters: { blue: 3, red: 3 }, occupiedHeadquarters: { blue: 0, red: 0 },
  })
  assert.match(goalSummary(map), /70 分.*全部战略中枢/)
  for (const side of sides) {
    const towns = opening.cities.filter(city => city.owner === side)
    assert.equal(towns.length, 15)
    assert.ok(towns.every(city => city.terrain === 'town' && city.road && city.vp >= 1 && city.vp <= 20))
    assert.deepEqual(opening.bases[side].map(city => city.name).sort(), headquarters[side].slice().sort())
    assert.ok(opening.bases[side].every(city => city.owner === side && city.points === 5))
  }
  for (const [name, owner, points] of [
    ['贡宾嫩', 'red', 2], ['但泽', 'red', 4], ['伦贝格', 'red', 4],
    ['里加', 'blue', 3], ['维尔纳', 'blue', 4], ['基辅', 'blue', 3],
  ]) {
    const city = cityOn(opening, name)
    assert.deepEqual([city.owner, city.points, city.hq], [owner, points, undefined])
  }
})

test('East road and land networks stay connected and sea and rivers block workshop deployment', () => {
  const start = named('贡宾嫩')
  const onRoad = at => !!map.cells[at].road
  assert.equal(reach([start], onRoad).size, map.cells.filter(cell => cell.road).length)
  assert.equal(reach([start], isLand).size, map.cells.filter(cell => cell.terrain !== 'river').length)
  assert.ok(map.cells.some(cell => cell.terrain === 'bridge' && cell.road))
  assert.ok(map.cells.some(cell => cell.terrain === 'river' && !cell.sea))
  for (const name of ['波罗的海', '黑海']) assert.equal(map.cells[named(name)].sea, true)
  for (const cell of map.cells) {
    if (cell.sea) assert.equal(cell.terrain, 'river')
    if (cell.terrain === 'river') assert.ok(!cell.road && !cell.objective)
  }
  for (const at of [named('波罗的海'), named('黑海'), map.cells.findIndex(cell => cell.terrain === 'river' && !cell.sea)]) {
    assert.ok('message' in paint(map, at, { type: 'unit', side: 'blue', kind: 'infantry' }))
    assert.ok('message' in paint(map, at, { type: 'road', enabled: true }))
    const flooded = { ...map, units: [{ ...map.units[0], at }, ...map.units.slice(1)] }
    assert.ok('message' in checkMap(flooded), 'Import must reject a unit in water at ' + at)
  }
})

test('Every East starting unit has a path to a friendly supply town with enemy positions blocked', () => {
  for (const side of sides) {
    const enemy = new Set(map.units.filter(unit => unit.side !== side).map(unit => unit.at))
    const starts = opening.cities.filter(city => city.owner === side).map(city => city.at)
    const supplied = reach(starts, at => isLand(at) && !enemy.has(at))
    for (const unit of map.units.filter(unit => unit.side === side)) {
      assert.ok(supplied.has(unit.at), 'Starting unit has no supply route: ' + unit.id + ' ' + unit.name)
    }
  }
})

test('Workshop round-trips the real East map and retains its fields through editing and undo', () => {
  const saved = JSON.parse(JSON.stringify(map))
  const imported = checkMap(saved)
  assert.ok('scenario' in imported, imported.message)
  assert.deepEqual(imported.scenario, saved)
  assert.equal(readiness(imported.scenario).problem, '')
  const at = named('科夫诺')
  const edited = paint(imported.scenario, at, { type: 'name', name: '科夫诺要塞' })
  assert.ok('scenario' in edited, edited.message)
  const expected = structuredClone(saved)
  expected.cells[at].name = '科夫诺要塞'
  const next = change(begin(imported.scenario), edited.scenario)
  assert.deepEqual(checkMap(JSON.parse(JSON.stringify(next.present))), { scenario: expected })
  const undone = change(next, 'undo')
  assert.deepEqual(undone.present, saved)
  assert.deepEqual(change(undone, 'redo').present, expected)
})

test('Public ownership transfers points on capture and recapture without exposing hidden units', () => {
  const board = { cells: map.cells.map(cell => ({ ...cell })), get units() { throw Error('Scores must use public cells') } }
  const city = cityOn(situation(board), '贡宾嫩')
  assert.deepEqual(afterCapture(opening, city, 'blue', 70), {
    gain: 2, ours: 52, theirs: 48, overrun: false, need: 18,
  })
  const captured = applyCapture(board, city, 'blue')
  assert.equal(captured.total, 100)
  assert.deepEqual(captured.score, { blue: 52, red: 48 })
  const recapture = cityOn(captured, '贡宾嫩')
  assert.deepEqual(afterCapture(captured, recapture, 'red', 70), {
    gain: 2, ours: 50, theirs: 50, overrun: false, need: 20,
  })
  assert.deepEqual(applyCapture(board, recapture, 'red'), opening)
})

test('Capturing the threshold objective predicts exactly 70 for either faction', () => {
  for (const [side, earlier, last, before] of [
    ['blue', ['但泽', '布雷斯劳', '普热梅希尔', '伦贝格', '坦能堡'], '贡宾嫩', 68],
    ['red', ['维尔纳', '布列斯特', '里加', '格罗德诺', '明斯克'], '基辅', 67],
  ]) {
    const board = { cells: map.cells.map(cell => ({ ...cell })) }
    for (const name of earlier) applyCapture(board, cityOn(opening, name), side)
    const current = situation(board)
    const other = side === 'blue' ? 'red' : 'blue'
    const target = cityOn(current, last)
    assert.equal(current.score[side], before)
    assert.deepEqual(afterCapture(current, target, side, map.victoryTarget), {
      gain: 70 - before, ours: 70, theirs: 30, overrun: false, need: 0,
    })
    const captured = applyCapture(board, target, side)
    assert.deepEqual(captured.score, { [side]: 70, [other]: 30 })
    assert.equal(afterCapture(captured, cityOn(captured, last), side, map.victoryTarget).gain, 0)
  }
})

test('Only the last enemy headquarters predicts surrender below the score target', () => {
  for (const side of sides) {
    const other = side === 'blue' ? 'red' : 'blue'
    const board = { cells: map.cells.map(cell => ({ ...cell })) }
    const names = headquarters[other]
    for (const [index, name] of names.entries()) {
      const current = situation(board)
      const city = cityOn(current, name)
      const projection = afterCapture(current, city, side, map.victoryTarget)
      assert.deepEqual(projection, {
        gain: 5, ours: 55 + 5 * index, theirs: 45 - 5 * index,
        overrun: index === 2, need: 15 - 5 * index,
      })
      const captured = applyCapture(board, city, side)
      assert.equal(captured.falls[other], index + 1)
      assert.equal(cityOn(captured, name).hq, other)
    }
    const restored = applyCapture(board, cityOn(situation(board), names[0]), other)
    assert.equal(restored.falls[other], 2)
    assert.deepEqual(afterCapture(restored, cityOn(restored, names[0]), side, map.victoryTarget), {
      gain: 5, ours: 65, theirs: 35, overrun: true, need: 5,
    })
  }
})

test('Sector boundaries follow rows in East and columns in the existing western scenarios', () => {
  const eastRows = [[0, 0], [21, 0], [22, 1], [42, 1], [43, 2], [63, 2]]
  for (const [row, sector] of eastRows) {
    for (const column of [0, 47, 95]) assert.equal(sectorFor(map, row * map.width + column), sector)
  }
  for (const legacy of [...campaigns, grandCampaign]) {
    assert.deepEqual(sectorsFor(legacy), ['西翼', '中央', '东翼'])
    assert.deepEqual(factionFor(legacy), { blue: '协约国', red: '同盟国' })
    assert.match(goalSummary(legacy), /过半据点 120 分钟/)
    const { width, height } = legacy
    const centerStart = Math.ceil(width / 3)
    const eastStart = Math.ceil(2 * width / 3)
    for (const row of [0, Math.floor(height / 2), height - 1]) {
      for (const [column, sector] of [[0, 0], [centerStart - 1, 0], [centerStart, 1],
        [eastStart - 1, 1], [eastStart, 2], [width - 1, 2]]) {
        assert.equal(sectorFor(legacy, row * width + column), sector, legacy.name)
      }
    }
  }
})

test('Custom and disabled thresholds preserve the eastern score weights and deadline draw', () => {
  const clock = { holdSide: '', holdMinutes: 0 }
  const city = cityOn(opening, '柯尼斯堡')
  assert.deepEqual(resolveSettlement(map), { scoreTarget: 70, timeLimit: 0, holdMinutes: 0 })
  const high = { ...map, ...clock, settlement: { scoreTarget: 82 } }
  const low = { ...high, settlement: { scoreTarget: 55 } }
  expectProjection(high, false, '', 27)
  expectProjection(low, true, 'blue', 0)
  const off = { ...high, settlement: { scoreTarget: 0, timeLimit: 90 } }
  expectProjection(off, false, '', 0)
  assert.doesNotMatch(goalSummary(off), /70|82|胜利点/)
  assert.match(goalSummary(off), /90 个战场分钟.*同分平局/)
  const alreadyHeld = forecastCapture(off, opening, cityOn(opening, '华沙'), 'blue')
  assert.equal(alreadyHeld.deadline, 'draw')
  assert.equal(alreadyHeld.immediate, '')
  assert.equal(forecastCapture(off, opening, cityOn(opening, '华沙'), 'red').deadline, 'red')

  function expectProjection(state, reached, immediate, need) {
    const prediction = forecastCapture(state, opening, city, 'blue')
    assert.deepEqual([prediction.ours, prediction.theirs, prediction.ourTarget, prediction.immediate, prediction.need],
      [55, 45, reached, immediate, need])
  }
})

test('Closing the score target still permits the last headquarters to decide the battle', () => {
  const board = { cells: map.cells.map(cell => ({ ...cell })) }
  const state = { ...map, holdSide: '', holdMinutes: 0, settlement: { scoreTarget: 0 } }
  for (const name of ['克拉科夫', '柯尼斯堡']) applyCapture(board, cityOn(opening, name), 'blue')
  const occupied = situation(board)
  const last = forecastCapture(state, occupied, cityOn(occupied, '波森'), 'blue')
  assert.deepEqual([last.ours, last.theirs, last.ourHQ, last.remaining, last.immediate], [65, 35, true, 0, 'blue'])
  const rescue = forecastCapture(state, occupied, cityOn(occupied, '柯尼斯堡'), 'red')
  assert.deepEqual([rescue.ours, rescue.theirs, rescue.theirRemaining, rescue.immediate], [45, 55, 2, ''])

  for (const name of ['华沙', '科夫诺', '罗夫诺']) applyCapture(board, cityOn(opening, name), 'red')
  const crossed = situation(board)
  const joint = forecastCapture(state, crossed, cityOn(crossed, '波森'), 'blue')
  assert.deepEqual([joint.ourHQ, joint.theirHQ, joint.immediate], [true, true, 'draw'])
  const restored = forecastCapture(state, crossed, cityOn(crossed, '华沙'), 'blue')
  assert.deepEqual([restored.theirHQ, restored.theirRemaining, restored.immediate], [false, 1, ''])
})

test('Legacy score, majority hold and deadline are independent conditions', () => {
  const cells = ['blue', 'blue', 'red', 'red', undefined].map((owner, at) => ({ owner, name: String(at), objective: true }))
  const board = situation({ cells })
  const clock = { holdSide: '', holdMinutes: 0 }
  assert.deepEqual(resolveSettlement({}), { scoreTarget: 0, timeLimit: 0, holdMinutes: 120 })
  const options = { ...clock, settlement: { scoreTarget: 4, timeLimit: 24, holdMinutes: 7 } }
  const winTime = forecastCapture(options, board, board.cities[4], 'blue')
  assert.deepEqual([winTime.gain, winTime.ours, winTime.theirs, winTime.need, winTime.immediate], [1, 3, 2, 1, ''])
  assert.deepEqual(winTime.hold, { leader: 'blue', held: 0, threshold: 3, remaining: 7 })
  assert.equal(winTime.deadline, 'blue')
  const off = { ...options, settlement: { ...options.settlement, holdMinutes: 0 } }
  assert.equal(forecastCapture(off, board, board.cities[4], 'blue').hold.leader, '')
  assert.doesNotMatch(goalSummary({ ...off, cells }), /连续控制|120/)
  const owned = situation({ cells: cells.map((cell, at) => at === 4 ? { ...cell, owner: 'blue' } : cell) })
  const counting = { ...options, holdSide: 'blue', holdMinutes: 3 }
  assert.equal(forecastCapture(counting, owned, owned.cities[4], 'blue').hold.remaining, 4)
  const recapture = forecastCapture(counting, owned, owned.cities[4], 'red')
  assert.deepEqual(recapture.hold, { leader: 'red', held: 0, threshold: 3, remaining: 7 })
})
