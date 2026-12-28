import { isDeepStrictEqual } from 'node:util'
import { check, checkFog, enter, finishRoom, run, setStage } from './smoke.mjs'

const width = 24
const height = 9
const at = (x, y) => y * width + x
const rider = 'blue-rider'
const blueInfantry = 'blue-infantry'
const redInfantry = 'red-infantry'
const defense = [at(3, 2)]
const attack = [at(5, 2)]
const hold = [at(6, 2)]
const spare = [at(7, 2)]
const redrawn = [at(8, 2)]
const order = (action, fields = {}) => ({ type: 'army', armyId: 1, action, ...fields })

function fixture() {
  const cells = Array.from({ length: width * height }, () => ({ terrain: 'plain' }))
  for (let x = 2; x <= 8; x++) cells[at(x, 2)].road = true
  cells[at(2, 2)] = { terrain: 'town', road: true, objective: true, owner: 'blue' }
  cells[at(22, 7)] = { terrain: 'town', objective: true, owner: 'red' }
  const units = [
    [rider, 'blue', 'cavalry', at(2, 2)],
    [blueInfantry, 'blue', 'infantry', at(19, 7)],
    [redInfantry, 'red', 'infantry', at(20, 7)],
  ].map(([id, side, kind, position]) => ({
    id,
    side,
    kind,
    at: position,
    name: `Stage ${id}`,
    hp: 100,
    morale: 100,
    supply: 100,
    path: null,
    progress: 0,
    fighting: false,
  }))
  return { name: 'Stage exercise', width, height, cells, units }
}

function same(actual, expected, message) {
  check(isDeepStrictEqual(actual, expected), message)
}

function army(room) {
  const result = room.state.armies?.find((a) => a.id === 1 && a.side === 'blue')
  check(result, 'Blue army is missing')
  return result
}

function getUnit(room, id) {
  const result = room.state.units.find((u) => u.id === id)
  check(result, 'Expected friendly unit is missing')
  return result
}

function publicView({ rules, code, hostId, players, solo, speed, state }) {
  const { cells, minute, winner, holdSide, holdMinutes } = state
  return { rules, code, hostId, players, solo, speed, cells, minute, winner, holdSide, holdMinutes }
}

function inspect(room, side, scenario) {
  check(room.rules === 5, 'Expected rules version 5')
  checkFog(room, side, scenario)
  check(
    (room.state.armies ?? []).every((a) => a.side === side),
    'Opponent stages or doctrine leaked',
  )
  const friendly = new Set()
  for (const u of room.state.units) {
    if (u.side !== side) {
      check(!('disruption' in u) && !('regroupUntil' in u), 'Private organization state on an enemy unit')
      continue
    }
    friendly.add(u.id)
    const { disruption = 0, regroupUntil = 0 } = u
    check(Number.isInteger(disruption) && disruption >= 0 && disruption <= 100, 'Invalid unit disruption')
    check(
      Number.isInteger(regroupUntil) && (regroupUntil === 0 || regroupUntil > room.state.minute),
      'Invalid regroup time',
    )
  }
  for (const b of room.state.battles ?? []) {
    check(friendly.has(b.unitId), 'Opponent battle reading leaked')
    check(
      Number.isInteger(b.at) &&
        b.at >= 0 &&
        b.at < room.state.cells.length &&
        Number.isInteger(b.width) &&
        b.width > 0 &&
        Number.isInteger(b.power) &&
        b.power >= 0,
      'Invalid battle reading',
    )
    check(
      ['flank', 'combined', 'supporting'].every((k) => b[k] === undefined || typeof b[k] === 'boolean'),
      'Invalid battle flags',
    )
  }
}

async function exercise() {
  const scenario = fixture()
  setStage('Three-seat rules and fog')
  let host = await enter('Blue host', {
    type: 'create',
    name: 'Blue Host',
    side: 'blue',
    solo: false,
    scenario,
  })
  inspect(await host.receive('state'), 'blue', scenario)
  const { code } = host.seat
  const ally = await enter('Blue teammate', { type: 'join', code, name: 'Blue Ally', side: 'blue' })
  await host.receive('state')
  await ally.receive('state')
  const red = await enter('Red opponent', { type: 'join', code, name: 'Red Opponent', side: 'red' })

  // 双方比较公开字段。同阵营另外比对整帧，包括队列、态度和战斗读数。
  function receive(client, side, matches = () => true) {
    return client.receive(
      'state',
      (frame) => {
        inspect(frame, side, scenario)
        return matches(frame)
      },
      8_000,
    )
  }

  async function broadcast(matches) {
    const blue = await receive(host, 'blue', matches)
    const sameTick = (frame) => frame.state.minute === blue.state.minute && frame.speed === blue.speed
    const [peer, enemy] = await Promise.all([receive(ally, 'blue', sameTick), receive(red, 'red', sameTick)])
    same(peer, blue, 'Teammates received different snapshots')
    same(publicView(enemy), publicView(blue), 'Public state differs across sides')
    check(
      defense.concat(attack, hold, spare, redrawn).every((cell) => !enemy.state.visible[cell]),
      'Stage fixture is visible to opponent',
    )
    return [blue, enemy]
  }

  async function command(message, sender = ally) {
    const own = await sender.command(message)
    inspect(own, 'blue', scenario)
    const peer = await receive(sender === ally ? host : ally, 'blue')
    same(own, peer, 'Private stage change did not reach both teammates')
    check(own.speed === 0, 'Stage command changed clock speed')
    return own
  }

  async function speed(value, matches = () => true) {
    host.send({ type: 'speed', speed: value })
    return broadcast((frame) => frame.speed === value && matches(frame))
  }

  const [opening, redOpening] = await broadcast()
  check(
    opening.players.length === 3 && opening.speed === 0 && opening.state.minute === 0,
    'Invalid initial room',
  )
  check(
    opening.players.filter((p) => p.side === 'blue' && p.online).length === 2 &&
      opening.players.some((p) => p.id === red.seat.id && p.side === 'red' && p.online),
    'Invalid seat alignment',
  )

  setStage('Stage queue and atomic rejection')
  await ally.rejectCommand(order('queue-attack', { line: attack }), /no active plan/i)
  const formed = await command(order('defend', { unitIds: [rider], line: defense }))
  same(army(formed).front, defense, 'Initial defense line missing')
  await command(order('queue-attack', { line: attack }))
  await command(order('queue-defend', { line: hold }))
  const full = await command(order('queue-attack', { line: spare }))
  const progress = army(full).progress
  check(
    progress?.ready === 0 && progress.need === 1 && progress.reason === 'anchor',
    'Wrong stage readiness report',
  )
  const firstTwo = [
    { mode: 'attack', line: attack },
    { mode: 'defend', line: hold },
  ]
  same(army(full).queue, [...firstTwo, { mode: 'attack', line: spare }], 'Stage queue is not FIFO')
  await ally.rejectCommand(order('queue-defend', { line: redrawn }), /stage queue full/i)
  await red.rejectCommand(order('next-stage', { side: 'blue' }), /no active plan/i)
  const [afterOverflow] = await speed(0)
  same(afterOverflow.state, full.state, 'Rejected order changed battle state')

  const undone = await command(order('undo-stage'))
  same(army(undone).queue, firstTwo, 'Undo did not remove only the tail stage')
  await ally.rejectCommand(order('queue-attack', { line: [attack[0], redrawn[0]] }), /invalid line/i)
  const [afterBadLine] = await speed(0)
  same(afterBadLine.state, undone.state, 'Rejected line changed battle state')
  console.log('[PASS] Teammates shared the FIFO queue, limits, undo and atomic rejection')

  setStage('Doctrine and paused queue')
  for (const doctrine of ['assault', 'careful', 'balanced', 'careful']) {
    const changed = await command(order(`doctrine-${doctrine}`), host)
    const expected = doctrine === 'balanced' ? undefined : doctrine
    check(army(changed).doctrine === expected, 'Wrong doctrine or balanced field not omitted')
    same(army(changed).queue, firstTwo, 'Doctrine changed the stage queue')
    same(getUnit(changed, rider).path, getUnit(formed, rider).path, 'Doctrine changed the active route')
  }
  const paused = await command(order('pause'))
  check(army(paused).paused, 'Army plan did not pause')
  await host.rejectCommand(order('next-stage'), /plan is paused/i)
  await red.rejectCommand(order('next-stage'), /no active plan/i)
  const [verified, redVerified] = await speed(0)
  same(verified.state, paused.state, 'Rejected advance changed the paused plan')
  same(redVerified.state, redOpening.state, 'Paused private orders changed enemy state')
  const [elapsed, opposing] = await speed(8, (frame) => frame.state.minute >= 8)
  same(army(elapsed).queue, firstTwo, 'Paused army advanced its queue with the clock')
  check(getUnit(elapsed, rider).at === at(2, 2), 'Paused army marched with the clock')
  for (const [frame, id] of [
    [elapsed, blueInfantry],
    [opposing, redInfantry],
  ]) {
    check(getUnit(frame, id).disruption > 0, 'Engaged unit did not accumulate disruption')
    check(
      frame.state.battles?.some((b) => b.unitId === id),
      'Friendly engagement has no battle reading',
    )
  }
  await speed(0)
  console.log(
    '[PASS] Doctrine was shared privately, paused stages stayed put and combat exposed only friendly readings',
  )

  setStage('Reconnect with queued stages')
  const seat = host.seat
  host.ws.close()
  const departed = (frame) => frame.players.some((p) => p.id === seat.id && !p.online)
  const [offline] = await Promise.all([receive(ally, 'blue', departed), receive(red, 'red', departed)])
  host = await enter('Resumed host', { type: 'resume', code, token: seat.token })
  const [restored] = await broadcast()
  check(
    host.seat.id === seat.id &&
      restored.hostId === seat.id &&
      restored.speed === 0 &&
      restored.players.some((p) => p.id === seat.id && p.online),
    'Host did not recover its paused seat',
  )
  same(restored.state, offline.state, 'Reconnect changed queue, doctrine or army position')

  setStage('Automatic and explicit advancement')
  const resumed = await command(order('resume'))
  check(!army(resumed).paused && army(resumed).mode === 'defend', 'Resume did not restore active defense')
  same(army(resumed).queue, firstTwo, 'Resume changed the stage queue')
  const [advanced] = await speed(8, (frame) => army(frame).mode === 'attack')
  check(
    advanced.state.minute > resumed.state.minute && getUnit(advanced, rider).at === defense[0],
    'Army did not reach the defense line before automatic advancement',
  )
  same(army(advanced).offensive, attack, 'Automatic advance did not activate the first queued line')
  same(army(advanced).queue, [firstTwo[1]], 'Automatic advance consumed the wrong stages')
  const [stopped] = await speed(0)
  check(army(stopped).mode === 'attack', 'Fixture advanced too far before explicit advance')
  const advancedEarly = await command(order('next-stage'))
  same(army(advancedEarly).front, hold, 'Explicit advance did not activate the remaining defense line')
  check(
    army(advancedEarly).mode === 'defend' && !army(advancedEarly).queue?.length,
    'Explicit advance did not consume exactly one stage',
  )
  await ally.rejectCommand(order('next-stage'), /no queued stage/i)

  setStage('Redraw and leave')
  await command(order('queue-attack', { line: spare }))
  const replacement = await command(order('defend', { line: redrawn }))
  same(army(replacement).front, redrawn, 'Redraw did not replace the active line')
  check(
    !army(replacement).queue?.length && army(replacement).doctrine === 'careful',
    'Redraw retained stale stages or cleared doctrine',
  )
  check(!army(replacement).progress, 'Replaced plan retained an invalid readiness report')
  await speed(0)
  await red.leave()
  await Promise.all([host.receive('state'), ally.receive('state')])
  await ally.leave()
  await host.receive('state', (frame) => frame.players.length === 1)
  await finishRoom(host)
  console.log('[PASS] Reconnect, automatic arrival-triggered transition, explicit advance, redraw and cleanup')
}

await run('stages.mjs', exercise, 'V5 stages verified')
