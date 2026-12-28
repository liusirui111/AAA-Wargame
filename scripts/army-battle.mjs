import { setTimeout as sleep } from 'node:timers/promises'
import { isDeepStrictEqual } from 'node:util'
import { check, checkFog, enter, finishRoom, run, setStage } from './smoke.mjs'

const width = 24
const height = 9
const at = (x, y) => y * width + x
const front = [at(4, 3), at(4, 4)]
const offensive = [at(5, 3), at(5, 4)]
const nextLine = [at(6, 3), at(6, 4)]
const reserve = 'blue-reserve'
const members = ['blue-advance', 'blue-support']
const redId = 'red-rear'
const redGoal = at(19, 6)
const movementTimeout = 20_000

function fixture() {
  const cells = Array.from({ length: width * height }, () => ({ terrain: 'plain' }))
  cells[at(1, 2)] = { terrain: 'town', objective: true, owner: 'blue' }
  cells[at(21, 6)] = { terrain: 'town', objective: true, owner: 'red' }
  cells[offensive[0]] = { terrain: 'town', objective: true, name: 'Central ground' }
  const units = [
    [members[0], 'blue', 'infantry', at(3, 3)],
    [members[1], 'blue', 'infantry', at(3, 4)],
    [reserve, 'blue', 'cavalry', at(1, 2)],
    [redId, 'red', 'infantry', at(20, 6)],
  ].map(([id, side, kind, position]) => ({
    id, side, kind, name: `Exercise ${id}`, at: position,
    hp: 100, morale: 100, supply: 100, progress: 0, path: null, fighting: false,
  }))
  return { name: 'Army command exercise', width, height, cells, units }
}

function armyOrder(action, fields = {}, armyId = 1) {
  return { type: 'army', armyId, action, ...fields }
}

function findArmy(room, id = 1) {
  return (room.state.armies ?? []).find(a => a.id === id)
}

function getArmy(room, id = 1) {
  const army = findArmy(room, id)
  check(army, 'Expected army is absent')
  return army
}

function getUnit(room, id) {
  const unit = room.state.units.find(u => u.id === id)
  check(unit, 'Expected friendly unit is absent')
  return unit
}

function same(first, second, message) {
  check(isDeepStrictEqual(first, second), message)
}

function armyView(room, side, scenario) {
  const armies = room.state.armies ?? []
  check(Array.isArray(armies) && armies.every(a => a.side === side), 'Opponent army data leaked')
  for (const a of armies) {
    check(a.members.length > 0 && a.members.every(id => getUnit(room, id).side === side), 'Army contains foreign units')
    for (const id of [...Object.keys(a.targets ?? {}), ...(a.manual ?? [])]) {
      check(a.members.includes(id), 'Army retained data for a nonmember')
    }
  }
  if (!room.state.winner) {
    checkFog(room, side, scenario)
    check(room.state.units.every(u => u.side === side), 'Unseen formation appeared in the opposing snapshot')
    const hidden = side === 'blue' ? [redGoal] : [...front, ...offensive]
    check(hidden.every(cell => room.state.visible[cell] === false), 'Opponent plan area became visible without reconnaissance')
  }
}

function publicView(room) {
  const { code, hostId, solo, speed, players } = room
  const { cells, minute, holdSide, holdMinutes, winner } = room.state
  return { code, hostId, solo, speed, players, cells, minute, holdSide, holdMinutes, winner }
}

function assertTargets(room, line) {
  const targets = getArmy(room).targets ?? {}
  const cells = members.map(id => targets[id])
  check(cells.every(target => line.includes(target)) && new Set(cells).size === members.length,
    'Army did not assign distinct positions along the line')
  return targets
}

async function exercise() {
  const scenario = fixture()
  setStage('Open three seats')
  let host = await enter('Blue host', { type: 'create', name: 'Blue Command', side: 'blue', solo: false, scenario })
  await host.receive('state')
  const { code } = host.seat
  const ally = await enter('Blue teammate', { type: 'join', code, name: 'Blue Staff', side: 'blue' })
  await host.receive('state')
  await ally.receive('state')
  const red = await enter('Red opponent', { type: 'join', code, name: 'Red Command', side: 'red' })

  function receive(client, side, match, wait) {
    return client.receive('state', room => {
      armyView(room, side, scenario)
      return match(room)
    }, wait)
  }

  // 同一阵营比对完整快照，敌我只比对同一轮广播的公开状态。
  async function broadcast(match = () => true, wait = movementTimeout) {
    const own = await receive(host, 'blue', match, wait)
    const sameFrame = room => room.state.minute === own.state.minute && room.speed === own.speed
    const [peer, enemy] = await Promise.all([
      receive(ally, 'blue', sameFrame, wait), receive(red, 'red', sameFrame, wait),
    ])
    same(own, peer, 'Teammates disagree on the broadcast snapshot')
    same(publicView(own), publicView(enemy), 'Opposing clients disagree on public state')
    return [own, enemy]
  }

  async function command(sender, message) {
    const frame = await sender.command(message)
    const peer = await (sender === host ? ally : host).receive('state')
    armyView(frame, 'blue', scenario)
    same(frame, peer, 'Army command was not shared with teammate')
    check(frame.speed === 0, 'Command changed the paused clock speed')
    return frame
  }

  const [opening] = await broadcast()
  check(opening.players.length === 3 && opening.hostId === host.seat.id && opening.speed === 0, 'Invalid three-seat room')
  check(opening.players.filter(p => p.side === 'blue' && p.online).length === 2 &&
    opening.players.some(p => p.id === red.seat.id && p.side === 'red' && p.online), 'Wrong seat alignment')

  setStage('Formation and appointments')
  const formed = await command(ally, armyOrder('form', { unitIds: members }))
  same([...getArmy(formed).members].sort(), [...members].sort(), 'Formation did not keep both selected units')
  check(getArmy(formed).mode === 'idle', 'New army should have no active plan')
  await host.rejectCommand(armyOrder('form', { unitIds: [reserve] }), /slot occupied/i)
  await ally.rejectCommand(armyOrder('assign', { unitIds: [reserve, redId] }), /members/i)
  await red.rejectCommand(armyOrder('pause', { side: 'blue' }), /army not found/i)
  const foreign = await red.rejectCommand(armyOrder('form', { unitIds: [members[0]], side: 'blue' }), /members/i)
  same(await red.rejectCommand(armyOrder('form', { unitIds: ['unused-unit'] }), /members/i), foreign,
    'Army request exposed a foreign unit ID')

  const appointed = await command(host, armyOrder('appoint', { general: 2 }))
  check(getArmy(appointed).general === 2 && members.every(id => getUnit(appointed, id).general === 2),
    'Army general did not reach all members')
  check(!getArmy(appointed).members.includes(reserve) && !getUnit(appointed, reserve).general,
    'Rejected batch assignment changed a valid unit')
  await ally.rejectCommand({ type: 'tactic', action: 'appoint', unitId: members[0], target: 1 }, /army appointment/i)
  await host.rejectCommand(armyOrder('appoint', { general: 4 }), /invalid general/i)

  await command(ally, armyOrder('form', { unitIds: [reserve] }, 2))
  const merged = await command(ally, armyOrder('assign', { unitIds: [reserve] }))
  check(!findArmy(merged, 2) && getArmy(merged).members.includes(reserve) && getUnit(merged, reserve).general === 2,
    'Transferred unit left an empty army or retained its former appointment')
  const detached = await command(host, armyOrder('remove', { unitIds: [reserve] }))
  check(!getArmy(detached).members.includes(reserve) && !getUnit(detached, reserve).general, 'Removed unit kept its army or general')
  await command(ally, armyOrder('form', { unitIds: [reserve] }, 2))
  const disbanded = await command(ally, armyOrder('disband', {}, 2))
  check(!findArmy(disbanded, 2) && getArmy(disbanded).members.length === 2, 'Disband affected the wrong army')

  const redPlan = await red.command(armyOrder('attack', { unitIds: [redId], line: [redGoal] }))
  armyView(redPlan, 'red', scenario)
  check(getArmy(redPlan).mode === 'attack', 'One-cell order did not form the red army')
  same(getArmy(redPlan).offensive, [redGoal], 'Red rally destination missing')
  const redGeneral = await red.command(armyOrder('appoint', { general: 2 }))
  check(getArmy(redGeneral).general === 2 && getUnit(redGeneral, redId).general === 2, 'Red army did not receive its general')
  console.log('[PASS] Shared formation, transfer, removal, disband, appointment and opposing slots')

  setStage('Defend continuous line')
  await ally.rejectCommand(armyOrder('defend', { line: [front[0], front[0]] }), /invalid line/i)
  await ally.rejectCommand(armyOrder('defend', { line: [front[0], redGoal] }), /invalid line/i)
  const defense = await command(ally, armyOrder('defend', { line: front }))
  same(getArmy(defense).front, front, 'Defense line missing')
  check(getArmy(defense).mode === 'defend' && !getArmy(defense).paused && !getArmy(defense).offensive?.length,
    'Defense did not enter active mode')
  assertTargets(defense, front)
  await sleep(250)
  check([host, ally, red].every(p => p.queue.length === 0), 'Private command, rejection or receipt reached another seat')
  host.send({ type: 'speed', speed: 8 })
  const [inPosition, enemy] = await broadcast(room => room.speed === 8 &&
    members.every(id => front.includes(getUnit(room, id).at) && getUnit(room, id).stance === 'dig'))
  const targets = assertTargets(inPosition, front)
  check(members.every(id => getUnit(inPosition, id).at === targets[id]), 'Members did not reach their assigned defense positions')
  check(getUnit(enemy, redId).at === redGoal, 'Red army did not reach its one-cell rally point')
  host.send({ type: 'speed', speed: 0 })
  await broadcast(room => room.speed === 0)
  console.log('[PASS] Defenders reached their line and dug in, red reached its separate rally')

  setStage('Attack, temporary override and plan pause')
  const attack = await command(ally, armyOrder('attack', { line: offensive }))
  same(getArmy(attack).front, front, 'Attack removed its reference defense line')
  same(getArmy(attack).offensive, offensive, 'Offensive line missing')
  check(getArmy(attack).mode === 'attack' && !getArmy(attack).paused, 'Attack did not enter active mode')
  assertTargets(attack, offensive)
  const [manual, following] = members
  const chosen = at(3, 3)
  const manualMove = await command(ally, { type: 'order', unitId: manual, target: chosen })
  check(getArmy(manualMove).manual?.includes(manual) && getUnit(manualMove, manual).path?.at(-1) === chosen &&
    getUnit(manualMove, following).path?.at(-1) === getArmy(manualMove).targets?.[following], 'Single-unit override changed the wrong routes')
  const halted = await command(host, armyOrder('pause'))
  check(getArmy(halted).paused && !getUnit(halted, following).path?.length, 'Paused plan did not stop its followers')
  same(getArmy(halted).front, front, 'Paused plan lost the defense line')
  same(getArmy(halted).offensive, offensive, 'Paused plan lost the attack line')
  host.send({ type: 'speed', speed: 8 })
  const [ticked] = await broadcast(room => room.speed === 8 && room.state.minute > halted.state.minute)
  check(getArmy(ticked).paused && getUnit(ticked, following).at === getUnit(halted, following).at &&
    !getUnit(ticked, following).path?.length, 'Paused plan advanced with the game clock')
  host.send({ type: 'speed', speed: 0 })
  await broadcast(room => room.speed === 0)
  const continued = await command(ally, armyOrder('resume'))
  const resumedArmy = getArmy(continued)
  check(!resumedArmy.paused && !resumedArmy.manual?.length &&
    members.every(id => getUnit(continued, id).path?.at(-1) === resumedArmy.targets?.[id] && offensive.includes(resumedArmy.targets[id])),
    'Resume did not return the manual member to the offensive')
  console.log('[PASS] Attack, single-unit override, plan pause and resumed advance')

  setStage('Active army across host reconnection')
  host.send({ type: 'speed', speed: 8 })
  await broadcast(room => room.speed === 8 && room.state.minute > continued.state.minute)
  const seat = host.seat
  host.ws.close()
  const offline = await receive(ally, 'blue', room => room.players.some(p => p.id === seat.id && !p.online))
  const offlineRed = await receive(red, 'red', room => room.players.some(p => p.id === seat.id && !p.online))
  same(publicView(offline), publicView(offlineRed), 'Host disconnect state differs between sides')
  check(offline.hostId === seat.id && offline.speed === 0 && getArmy(offline).mode === 'attack', 'Host disconnect lost leadership or the army plan')
  host = await enter('Blue host resumed', { type: 'resume', code, token: seat.token })
  const [restored] = await broadcast()
  check(host.seat.id === seat.id && restored.players.some(p => p.id === seat.id && p.online) && restored.speed === 0,
    'Host seat did not resume in the paused battle')
  same(restored.state, offline.state, 'Reconnection changed private army state')

  setStage('Advance, capture and cancel')
  host.send({ type: 'speed', speed: 8 })
  const [advanced] = await broadcast(room => members.every(id => offensive.includes(getUnit(room, id).at)) &&
    room.state.cells[offensive[0]].owner === 'blue')
  const attackTargets = assertTargets(advanced, offensive)
  check(members.every(id => getUnit(advanced, id).at === attackTargets[id]), 'Members did not reach their assigned attack positions')
  host.send({ type: 'speed', speed: 0 })
  await broadcast(room => room.speed === 0)
  const replaced = await command(ally, armyOrder('attack', { line: nextLine }))
  const moving = members.filter(id => getUnit(replaced, id).path?.length)
  check(moving.length > 0, 'Replacement attack did not set a route to cancel')
  const cleared = await command(ally, armyOrder('clear'))
  const idle = getArmy(cleared)
  check(idle.mode === 'idle' && idle.general === 2 && !idle.front?.length && !idle.offensive?.length &&
    !Object.keys(idle.targets ?? {}).length && moving.every(id => !getUnit(cleared, id).path?.length),
    'Clearing the plan did not remove its lines, targets and movement')
  console.log('[PASS] Private plan survived reconnect, advanced, captured its objective and was cancelled')

  setStage('Final review and leave')
  host.send({ type: 'speed', speed: 8 })
  const [terminal, terminalRed] = await broadcast(room => !!room.state.winner, 25_000)
  check(terminal.state.winner === 'blue' && terminal.speed === 0 && terminal.state.holdMinutes >= 120,
    'Captured objectives did not produce a stopped blue victory')
  check(members.every(id => getUnit(terminal, id).at === getUnit(cleared, id).at), 'Cleared army kept advancing')
  check(terminalRed.state.units.some(u => u.id === members[0]) && terminal.state.units.some(u => u.id === redId),
    'Final review did not reveal surviving formations')
  check(getArmy(terminal).side === 'blue' && getArmy(terminalRed).side === 'red', 'Army plans leaked during final review')
  await red.leave()
  await Promise.all([host.receive('state'), ally.receive('state')])
  await host.leave()
  const promoted = await ally.receive('state')
  check(promoted.hostId === ally.seat.id && promoted.players.length === 1, 'Remaining teammate did not become host')
  await finishRoom(ally)
  console.log('[PASS] Finished review without enemy plans, transferred leadership and removed the room')
}

async function compareHiddenDeployments() {
  setStage('Army pathfinding under fog')
  const line = [at(10, 3), at(10, 4)]

  // 两局只改变视野外敌军的位置，落在目标格的隐藏敌军不能改变下令时的回包。
  async function planAgainst(hiddenPosition) {
    const scenario = fixture()
    scenario.units.find(u => u.id === redId).at = hiddenPosition
    const client = await enter('Fog planner', {
      type: 'create', name: 'Blue Command', side: 'blue', solo: false, scenario,
    })
    const opening = await client.receive('state')
    check(line.every(cell => opening.state.visible[cell] === false) && opening.state.visible[hiddenPosition] === false,
      'Hidden-deployment fixture is visible before ordering')
    const planned = await client.command(armyOrder('attack', { unitIds: members, line }))
    armyView(planned, 'blue', scenario)
    assertTargets(planned, line)
    await finishRoom(client)
    return planned.state
  }

  const emptyLine = await planAgainst(at(20, 6))
  const hiddenBlocker = await planAgainst(line[0])
  same(emptyLine, hiddenBlocker, 'Army order response revealed a hidden blocker')
  console.log('[PASS] Hidden blocker did not affect command reply, planned targets or routes')
}

await run('army-battle.mjs', async () => {
  await exercise()
  await compareHiddenDeployments()
}, 'Army battle verified')
