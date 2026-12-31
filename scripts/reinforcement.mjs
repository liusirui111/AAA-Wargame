import { setTimeout as sleep } from 'node:timers/promises'
import { check, enter, run, setStage } from './smoke.mjs'
import { openBattle, closeBattle, same } from './victory.mjs'

const width = 12
const at = (x, y) => y * width + x
const town = (owner, vp = 1) => ({ terrain: 'town', objective: true, owner, vp })
const unit = (id, side, kind, position) => ({
  id, side, kind, at: position, name: 'Exercise ' + id, hp: 100, morale: 100, supply: 100,
  path: null, progress: 0, fighting: false,
})
const board = (height, victoryTarget) => ({
  name: 'Reinforcement exercise', width, height, victoryTarget, units: [],
  cells: Array.from({ length: width * height }, () => ({ terrain: 'plain' })),
})
const tactic = (action, unitId, target) => ({ type: 'tactic', action, unitId, target })
const buy = (id, amount) => tactic('reinforce', id, amount)
const barrage = (id, target) => tactic('barrage', id, target)
const unavailable = /^reinforcement unavailable$/i
const invalid = /^invalid reinforcement$/i

function troop(room, id) {
  const u = room.state.units.find(v => v.id === id)
  check(u, 'Expected surviving unit ' + id)
  return u
}

function funds(room, side, expected) {
  same(room.state.funds, { [side]: expected }, 'Wrong balance or enemy balance exposed to ' + side)
  for (const u of room.state.units) {
    if (u.side !== side) check(!u.routed && u.routTo == null && !u.regroupUntil && !u.disruption,
      'Enemy organization or retreat details exposed')
  }
}

// 先停表再下单，确保成功回执前的快照不会与正常时钟广播混淆。
async function advance(battle, done, observe = () => {}) {
  const { blue, ally, red } = battle
  blue.send({ type: 'speed', speed: 8 })
  const tick = await blue.receive('state', r => {
    check(!r.state.winner, 'Unexpected early victory')
    observe(r)
    return done(r)
  }, 35_000)
  blue.send({ type: 'speed', speed: 0 })
  const stopped = r => r.speed === 0 && r.state.minute >= tick.state.minute
  const room = await blue.receive('state', stopped)
  if (ally) same(await ally.receive('state', stopped), room, 'Teammate lost synchronization')
  const enemy = await red.receive('state', stopped)
  check(room.state.minute === enemy.state.minute, 'Clock disagreement at pause')
  return { room, enemy }
}

async function reconnect(battle, key) {
  const { seat, ws } = battle[key]
  ws.close()
  const others = [battle.blue, battle.ally, battle.red].filter(c => c && c !== battle[key])
  for (const c of others) await c.receive('state', r => r.players.some(p => p.id === seat.id && !p.online))
  const client = await enter('Reconnected seat', { type: 'resume', code: seat.code, token: seat.token })
  check(client.seat.id === seat.id, 'Reconnection changed seat')
  battle[key] = client
  const resumed = await client.receive('state')
  for (const c of others) await c.receive('state', r => r.players.some(p => p.id === seat.id && p.online))
  return resumed
}

async function frozen(battle, final, id, winner, surrendered) {
  const { blue } = battle
  check(final.speed === 0 && final.state.winner === winner && (final.state.surrendered || '') === surrendered,
    'Wrong terminal result or speed')
  await blue.rejectCommand(buy(id, 1), /^game over$/i)
  blue.send({ type: 'speed', speed: 8 })
  await blue.expectError(/^game over$/i)
  await sleep(1150)
  const resumed = await reconnect(battle, 'blue')
  same(resumed.state, final.state, 'Terminal clock, balance or battle state changed')
  await closeBattle(battle)
}

async function retreat() {
  setStage('Concentrated fire and retreat to town zero')
  const map = board(12, 3)
  map.cells[0] = town('blue')
  map.cells[at(1, 11)] = town('blue')
  map.cells[at(10, 10)] = town('red', 2)
  const start = at(3, 0)
  map.units.push(unit('horse', 'blue', 'cavalry', start), unit('field', 'blue', 'infantry', at(3, 9)),
    unit('observer', 'red', 'cavalry', at(4, 2)), unit('fieldgun', 'red', 'artillery', at(7, 9)))
  // 七门炮均距骑兵四格，首轮集中火力触发溃退，野外对照组另置南侧。
  const guns = [at(7, 0), at(6, 1), at(6, 2), at(5, 3), at(3, 4), at(4, 4), at(5, 4)]
  guns.forEach((pos, i) => map.units.push(unit('gun' + i, 'red', 'artillery', pos)))
  const battle = await openBattle(map)
  const { blue, red, opening, enemy } = battle
  funds(opening, 'blue', 100)
  funds(enemy, 'red', 100)
  const healthy = troop(opening, 'horse')
  check(healthy.hp === 100 && !healthy.disruption && !healthy.routed, 'Invalid starting strength')
  // 禁止冷却结束后自动补射，单独核验撤退和重整期间的兵力。
  await red.command({ type: 'army', action: 'fire-off', armyId: 0, unitIds: guns.map((_, i) => 'gun' + i) })
  for (const i of guns.keys()) await red.command(barrage('gun' + i, start))
  await red.command(barrage('fieldgun', at(3, 9)))
  const hit = await advance(battle, r => r.state.minute >= 8)
  const routed = troop(hit.room, 'horse')
  check(hit.room.state.minute === 8 && routed.at === start && routed.hp > 0 && routed.hp < 100 &&
    routed.disruption === 100 && routed.routed && !routed.regroupUntil, 'Full unit did not survive the first volley in rout')
  check(hit.enemy.state.units.some(u => u.side === 'blue' && u.at === start), 'Observer missed the routed contact')
  funds(hit.enemy, 'red', 100)
  const field = troop(hit.room, 'field')
  check(field.hp < 100 && !field.routed && !field.fighting && !field.path?.length,
    'Field rejection requires an idle damaged unit')
  await blue.rejectCommand(buy('field', 1), unavailable)
  await blue.rejectCommand(buy('horse', 1), unavailable)
  const visited = [start]
  let progress = false, destination = false
  const inspect = r => {
    const u = troop(r, 'horse')
    check(u.hp === routed.hp, 'Unexpected HP at minute ' + r.state.minute + ', cell ' + u.at + ': ' + routed.hp + ' -> ' + u.hp)
    if (u.at !== visited.at(-1)) {
      check(u.at === visited.at(-1) - 1, 'Retreat skipped a hex or moved away from nearest town')
      visited.push(u.at)
    }
    if (u.at !== 0) {
      check(u.routed && u.disruption === 100 && !u.regroupUntil, 'Regrouping started before arrival')
      if (u.routTo != null) {
        check(u.routTo === 0 && u.path?.at(-1) === 0, 'Nearest town zero lost as destination')
        destination = true
      }
      progress ||= u.progress > 0 && u.progress < 1
    }
  }
  inspect(hit.room)
  const arrival = await advance(battle, r => troop(r, 'horse').at === 0, inspect)
  const arrived = troop(arrival.room, 'horse')
  check(arrival.room.state.minute < 60, 'Fixture missed the pre-income check')
  funds(arrival.room, 'blue', 100)
  funds(arrival.enemy, 'red', 100)
  same(visited, [3, 2, 1, 0], 'Retreat was not stepwise')
  check(progress && destination && arrived.regroupUntil > arrival.room.state.minute && !arrived.path?.length,
    'Missing march progress, target or regroup period')
  await blue.rejectCommand(buy('horse', 1), unavailable)
  const recovered = await advance(battle, r => r.state.minute >= arrived.regroupUntil, inspect)
  const ready = troop(recovered.room, 'horse')
  check(!ready.routed && !ready.regroupUntil && ready.routTo == null && (ready.disruption || 0) < 100 &&
    ready.hp === routed.hp && ready.at === 0, 'Town recovery did not separate organization from HP')
  const hours = Math.floor(recovered.room.state.minute / 60)
  check(hours > 0, 'Missing hourly income window')
  funds(recovered.room, 'blue', 100 + 10 * hours)
  funds(recovered.enemy, 'red', 100 + 5 * hours)
  const restored = await blue.command(buy('horse', 1))
  funds(restored, 'blue', 99 + 10 * hours)
  check(troop(restored, 'horse').hp === ready.hp + 1, 'Paid reinforcement failed after regroup')
  console.log('[PASS] Rout HP=%d path=%s arrivalSnapshot=%d regroupDue=%d recoveredOrganization=%d',
    ready.hp, visited.join('-'), arrival.room.state.minute, arrived.regroupUntil, 100 - (ready.disruption || 0))
  setStage('Surrender freeze')
  const loss = await red.command({ type: 'surrender', action: 'vote' })
  funds(loss, 'red', 100 + 5 * hours)
  await frozen(battle, await blue.receive('state'), 'horse', 'blue', 'red')
  console.log('[PASS] Surrender froze funds, strength and clock')
}

// 两份订单各自都合法，合计恰为余额两倍。败方错误与胜方广播的先后由房间锁决定。
async function race(battle, before, amount) {
  const clients = [battle.blue, battle.ally]
  const ids = ['blue8', 'blue9']
  for (const [i, c] of clients.entries()) {
    check(100 - troop(before, ids[i]).hp >= amount, 'Race exceeds a single HP deficit')
    c.send({ ...buy(ids[i], amount), requestId: ++c.requestId })
  }
  const replies = await Promise.all(clients.map(async c => {
    let snapshot, receipt
    for (let i = 0; i < 2; i++) {
      const type = await c.until(() => c.queue.length && JSON.parse(c.queue[0]).type, 'race reply')
      check(['state', 'ack', 'error'].includes(type), 'Unexpected race packet')
      const msg = await c.receive(type)
      if (type === 'state') snapshot = msg
      else receipt = msg
    }
    check(snapshot && receipt?.requestId === c.requestId, 'Missing race state or receipt')
    check(receipt.type === 'ack' || /^insufficient funds$/i.test(receipt.message), 'Wrong race rejection')
    return { snapshot, paid: receipt.type === 'ack' }
  }))
  const after = replies[0].snapshot
  same(after, replies[1].snapshot, 'Concurrent buyers disagree')
  check(replies[0].paid !== replies[1].paid, 'Expected one successful purchase')
  funds(after, 'blue', 0)
  for (const [i, id] of ids.entries()) {
    check(troop(after, id).hp === troop(before, id).hp + (replies[i].paid ? amount : 0),
      'Race charged the wrong unit or granted free HP')
  }
  return after
}

async function economy() {
  setStage('Paired artillery and shared budget')
  const map = board(32, 12)
  map.cells[0] = town('')
  map.cells[at(11, 30)] = town('red', 11)
  map.cells[at(10, 0)] = town('blue')
  map.units.push(unit('defender', 'blue', 'infantry', at(10, 0)), unit('raider', 'red', 'infantry', at(11, 0)))
  map.units.push(unit('runner', 'blue', 'cavalry', at(0, 1)))
  // 每组相距四格且彼此隔开，双方均处在直射距离外。两支对照炮兵只改变兵力。
  for (let i = 0; i < 10; i++) {
    const y = 2 + 3 * i
    map.cells[at(2, y)] = town('blue')
    map.units.push(unit('blue' + i, 'blue', 'artillery', at(2, y)), unit('red' + i, 'red', 'artillery', at(6, y)))
    // 同距增设两门炮，使城镇减伤后仍有足够缺额验收军费耗尽和并发补员。
    for (const dy of [-1, 1]) map.units.push(unit('aux' + i + '_' + (dy + 1), 'red', 'artillery', at(5 + y % 2, y + dy)))
  }
  const battle = await openBattle(map, { teammate: true })
  const { blue, ally, red } = battle
  for (let i = 0; i < 10; i++) {
    // 暂停状态分两批下令，给每秒恢复十条的连接限额留出时间。
    if (i === 5) await sleep(1000)
    for (const id of ['red' + i, 'aux' + i + '_0', 'aux' + i + '_2']) await red.command(barrage(id, at(2, 2 + i * 3)))
  }
  let { room } = await advance(battle, r => r.state.minute >= 8)
  funds(room, 'blue', 100)
  const deficit = 100 - troop(room, 'blue0').hp
  check(deficit > 1 && deficit < 35 && !troop(room, 'blue0').routed, 'Invalid control damage')
  const defender = troop(room, 'defender')
  check(defender.fighting && defender.hp < 100 && !defender.routed, 'Expected a damaged town defender in combat')
  await blue.rejectCommand(buy('defender', 1), unavailable)
  const moving = await blue.command({ type: 'order', unitId: 'blue6', target: at(1, 20) })
  same(await ally.receive('state'), moving, 'Missing teammate march order')
  const marching = troop(moving, 'blue6')
  check(marching.hp < 100 && marching.at === at(2, 20) && marching.path?.length === 1 && !marching.fighting,
    'Expected an injured unit leaving its town')
  await blue.rejectCommand(buy('blue6', 1), unavailable)
  room = await blue.command({ type: 'order', unitId: 'blue6', target: -1 })
  same(await ally.receive('state'), room, 'Missing teammate stop order')
  funds(room, 'blue', 100)
  await red.rejectCommand(buy('blue0', 1), /^not your unit$/i)
  await red.rejectCommand(buy('unknown', 1), /^not your unit$/i)
  await blue.rejectCommand(buy('blue0', 0), invalid)
  await blue.rejectCommand(buy('blue0', -1), invalid)
  await blue.rejectCommand(buy('blue0', deficit + 1), invalid)

  const pay = async (id, amount) => {
    const before = room
    room = await blue.command(buy(id, amount))
    same(await ally.receive('state'), room, 'Missing shared purchase update')
    funds(room, 'blue', before.state.funds.blue - amount)
    const u = troop(before, id)
    same(troop(room, id), { ...u, hp: u.hp + amount }, 'Reinforcement changed more than HP')
  }
  await pay('blue0', 1)
  const receipt = blue.requestId
  blue.send({ ...buy('blue0', 1), requestId: receipt })
  check((await blue.receive('ack')).requestId === receipt, 'Duplicate payment receipt mismatch')
  blue.send({ ...buy('blue0', 2), requestId: receipt })
  await blue.expectError(/^invalid request$/i, receipt)
  await pay('blue0', deficit - 1)
  await blue.rejectCommand(buy('blue0', 1), invalid)
  const full = troop(room, 'blue0'), weak = troop(room, 'blue1')
  for (const key of ['kind', 'morale', 'supply', 'xp', 'general', 'disruption', 'stance', 'cutOff', 'readyAt']) {
    same(full[key], weak[key], 'Unequal attack control for ' + key)
  }
  check(full.hp === 100 && weak.hp === 100 - deficit, 'Strength control mismatch')
  for (let i = 0; i < 2; i++) {
    const fired = await blue.command(barrage('blue' + i, at(6, 2 + 3 * i)))
    same(await ally.receive('state'), fired, 'Missing firing order')
  }
  const impact = await advance(battle, r => r.state.minute >= room.state.minute + 8)
  room = impact.room
  const high = 100 - troop(impact.enemy, 'red0').hp
  const low = 100 - troop(impact.enemy, 'red1').hp
  check(high > low && low > 0, 'Injured unit did not inflict less damage')
  funds(impact.enemy, 'red', 100)
  check(!impact.enemy.state.events.some(e => /补充|军费/.test(e.text)), 'Private expense leaked through reports')
  console.log('[PASS] Controlled barrage: HP %d vs %d, damage %d vs %d', full.hp, weak.hp, high, low)

  setStage('Concurrent purchasing and reconnection')
  const last = Math.min(10, deficit)
  for (let i = 1; i < 8 && room.state.funds.blue > last; i++) {
    await pay('blue' + i, Math.min(100 - troop(room, 'blue' + i).hp, room.state.funds.blue - last))
  }
  funds(room, 'blue', last)
  const exhausted = await race(battle, room, last)
  await blue.rejectCommand(buy('blue7', 1), /^insufficient funds$/i)
  check(red.queue.length === 0, 'Private purchases triggered enemy broadcasts')
  const resumed = await reconnect(battle, 'ally')
  same(resumed.state, exhausted.state, 'Budget or HP changed on reconnect')
  funds(resumed, 'blue', 0)
  await battle.ally.rejectCommand(buy('blue7', 1), /^insufficient funds$/i)
  console.log('[PASS] Authorization, exact charges, replay, concurrent last %d funds and reconnect', last)

  setStage('Victory freeze')
  await blue.command({ type: 'order', unitId: 'runner', target: 0 })
  await battle.ally.receive('state')
  blue.send({ type: 'speed', speed: 8 })
  const won = await blue.receive('state', r => !!r.state.winner)
  same(await battle.ally.receive('state', r => !!r.state.winner), won, 'Final teammate state mismatch')
  const lost = await red.receive('state', r => !!r.state.winner)
  funds(lost, 'red', 100)
  funds(won, 'blue', 0)
  check(won.state.cells[0].owner === 'blue', 'Winning objective not captured')
  await frozen(battle, won, 'blue7', 'blue', '')
  console.log('[PASS] Victory froze funds, strength and clock')
}

// 在共享工具发出首个健康检查前限制目标地址。
const target = URL.canParse(process.argv[2]) && new URL(process.argv[2])
if (!target || target.protocol !== 'http:' || target.hostname !== '127.0.0.1' || !target.port) {
  console.error('Usage: node scripts/reinforcement.mjs http://127.0.0.1:PORT/')
  process.exitCode = 1
} else {
  await run('reinforcement.mjs', async () => {
    await retreat()
    await economy()
  }, 'Rout and reinforcement verified')
}
