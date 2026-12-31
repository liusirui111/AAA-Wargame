import { isDeepStrictEqual } from 'node:util'
import { check, checkFog, enter, finishRoom, run, setStage } from './smoke.mjs'

const width = 12
const height = 8
const at = (x, y) => y * width + x
const blueId = 'points-blue'
const redId = 'points-red'
const neutralAt = at(2, 2)
const redHQ = at(1, 3)
const vote = { type: 'surrender', action: 'vote' }
const withdraw = { type: 'surrender', action: 'withdraw' }

export function score(cells) {
  const points = { total: 0, blue: 0, red: 0 }
  for (const cell of cells) {
    if (!cell.objective) continue
    const value = cell.vp || 1
    points.total += value
    if (cell.owner === 'blue' || cell.owner === 'red') points[cell.owner] += value
  }
  return points
}

export function same(actual, expected, message) {
  check(isDeepStrictEqual(actual, expected), message)
}

function fixture(headquarters = false) {
  const cells = Array.from({ length: width * height }, () => ({ terrain: 'plain' }))
  const town = (index, owner, vp, hq) => {
    cells[index] = { terrain: 'town', road: true, objective: true, owner, vp, hq }
  }
  town(at(1, 2), 'blue', 3, headquarters ? 'blue' : undefined)
  town(at(1, 4), 'blue', 0)
  town(at(1, 5), 'blue')
  town(at(1, 6), 'blue')
  town(neutralAt, '', headquarters ? 2 : 3)
  town(redHQ, headquarters ? 'red' : '', headquarters ? 3 : undefined, headquarters ? 'red' : undefined)
  if (!headquarters) cells[redHQ] = { terrain: 'plain' }
  town(at(10, 6), 'red', 4)
  if (!headquarters) town(at(10, 5), 'red', 2)
  const units = [
    [blueId, 'blue', at(1, 2)],
    [redId, 'red', at(10, 6)],
  ].map(([id, side, position]) => ({
    id, side, at: position, name: `Exercise ${id}`, kind: 'cavalry',
    hp: 100, morale: 100, supply: 100, path: null, progress: 0, fighting: false,
  }))
  return { name: 'Victory exercise', width, height, cells, units, victoryTarget: headquarters ? 11 : 9 }
}

export async function openBattle(scenario, { solo = false, teammate = false } = {}) {
  const blue = await enter('Blue host', { type: 'create', name: 'Blue Host', side: 'blue', solo, scenario })
  let opening = await blue.receive('state')
  let ally, red, enemy
  let allied
  const code = blue.seat.code
  if (teammate) {
    ally = await enter('Blue teammate', { type: 'join', name: 'Blue Ally', side: 'blue', code })
    await blue.receive('state')
    await ally.receive('state')
  }
  if (!solo) {
    red = await enter('Red opponent', { type: 'join', name: 'Red Opponent', side: 'red', code })
    opening = await blue.receive('state')
    if (ally) allied = await ally.receive('state')
    enemy = await red.receive('state')
  }
  check(opening.rules === 6 && opening.state.victoryTarget === scenario.victoryTarget &&
    opening.state.minute === 0 && opening.speed === 0 && !opening.state.winner, 'Incorrect weighted room opening')
  checkFog(opening, 'blue', scenario)
  if (enemy) checkFog(enemy, 'red', scenario)
  if (allied) same(allied, opening, 'Blue teammates disagree on the opening snapshot')
  return { blue, ally, red, opening, enemy }
}

export function noVotes(room) {
  check(!('surrenderVotes' in room), 'Unexpected surrender votes in snapshot')
}

export function terminal(room, scenario, winner, surrendered, reason) {
  const { state } = room
  check(room.rules === 6 && room.speed === 0 && state.winner === winner, 'Incorrect result or terminal speed')
  check((state.surrendered || '') === surrendered, 'Wrong voluntary surrender marker')
  check(!state.holdSide && state.holdMinutes === 0, 'Weighted match used the old hold clock')
  noVotes(room)
  check(!state.visible || state.visible.length === scenario.cells.length && state.visible.every(Boolean),
    'Terminal review did not open the whole map')
  for (const original of scenario.units) {
    check(state.units.some(u => u.id === original.id && u.at >= 0 && u.side === original.side),
      'Terminal review lost a surviving unit or its identity')
  }
  check(state.events?.some(e => e.minute === state.minute && reason.test(e.text)), 'Terminal reason is missing')
}

export async function closeBattle({ blue, ally, red }) {
  if (red) await red.leave()
  if (ally) await ally.leave()
  await finishRoom(blue)
}

async function pointsAndHeadquarters(headquarters) {
  setStage(headquarters ? 'Capture enemy headquarters' : 'Hold a majority below the point threshold')
  const scenario = fixture(headquarters)
  const battle = await openBattle(scenario)
  const { blue, red } = battle
  same(score(battle.opening.state.cells), { total: 15, blue: 6, red: headquarters ? 7 : 6 }, 'Wrong opening weighted score')
  if (!headquarters) {
    const blueObjectives = scenario.cells.filter(c => c.objective && c.owner === 'blue').length
    check(blueObjectives * 2 > scenario.cells.filter(c => c.objective).length, 'Fixture does not start with a blue majority')
    blue.send({ type: 'speed', speed: 8 })
    const held = await blue.receive('state', r => r.state.minute >= 128 || !!r.state.winner, 23_000)
    check(!held.state.winner && !held.state.holdSide && held.state.holdMinutes === 0 &&
      held.state.minute >= 128 && score(held.state.cells).blue === 6, 'Below-threshold majority produced a timed victory')
    blue.send({ type: 'speed', speed: 0 })
    await blue.receive('state', r => r.speed === 0)
    await red.receive('state', r => r.state.minute >= held.state.minute && r.speed === 0)
    console.log('[PASS] More than 120 minutes with a majority below the point threshold did not win')
    setStage('Capture the points needed to win')
  }
  const target = headquarters ? redHQ : neutralAt
  const planned = await blue.command({ type: 'order', unitId: blueId, target })
  check(planned.state.units.find(u => u.id === blueId)?.path?.at(-1) === target, 'Capture order was not accepted')
  blue.send({ type: 'speed', speed: 8 })
  const won = await blue.receive('state', r => !!r.state.winner)
  const lost = await red.receive('state', r => !!r.state.winner)
  same(won.state.cells, lost.state.cells, 'Clients disagree on final objective ownership')
  check(won.state.cells[target].owner === 'blue' && won.state.minute === lost.state.minute,
    'Victory did not follow the same capture on both clients')
  same(score(won.state.cells), { total: 15, blue: 9, red: headquarters ? 4 : 6 }, 'Capture did not transfer weighted points')
  const reason = headquarters ? /中枢|司令部/ : /胜利点|分值|积分/
  terminal(won, scenario, 'blue', '', reason)
  terminal(lost, scenario, 'blue', '', reason)
  blue.send({ type: 'speed', speed: 8 })
  await blue.expectError(/^game over$/i)
  await closeBattle(battle)
  console.log(headquarters ? '[PASS] Headquarters capture forced defeat below the point threshold' :
    '[PASS] Capturing the deciding victory points ended the match')
}

async function voting() {
  setStage('Surrender eligibility and single-player confirmation')
  const scenario = fixture()
  const alone = await enter('Unopposed host', { type: 'create', name: 'Blue Host', side: 'blue', solo: false, scenario })
  await alone.receive('state')
  await alone.rejectCommand(vote, /opponent|enemy|opposing/i)
  await finishRoom(alone)
  const solo = await openBattle(scenario, { solo: true })
  terminal(await solo.blue.command(vote), scenario, 'red', 'blue', /主动投降/)
  await closeBattle(solo)

  setStage('Surrender vote privacy and withdrawal')
  const battle = await openBattle(scenario, { teammate: true })
  const { blue, red } = battle
  let { ally } = battle
  const first = await blue.command(vote)
  same(first.surrenderVotes, [blue.seat.id], 'First vote was not recorded')
  same(await ally.receive('state'), first, 'Teammate did not see the private vote')
  check(!first.state.winner, 'A single player surrendered for their team')
  await blue.rejectCommand(vote, /already voted/i)
  await ally.rejectCommand(withdraw, /not voted/i)
  const withdrawn = await blue.command(withdraw)
  noVotes(withdrawn)
  same(await ally.receive('state'), withdrawn, 'Withdrawal did not reach the teammate')
  check(red.queue.length === 0, 'Opponent received an instantaneous voting update')

  const pending = await blue.command(vote)
  same(await ally.receive('state'), pending, 'Teammate did not receive the renewed vote')
  blue.send({ type: 'speed', speed: 8 })
  const progressed = await blue.receive('state', r => r.state.minute >= 8)
  same(progressed.surrenderVotes, [blue.seat.id], 'Clock advancement lost the pending vote')
  check(progressed.speed === 8 && !progressed.state.winner, 'Pending vote blocked the battle clock')
  await ally.receive('state', r => r.state.minute === progressed.state.minute)
  noVotes(await red.receive('state', r => r.state.minute === progressed.state.minute))
  blue.send({ type: 'speed', speed: 0 })
  for (const seat of [blue, ally, red]) await seat.receive('state', r => r.speed === 0)

  setStage('Offline seat and reconnection voting rights')
  const seat = ally.seat
  ally.ws.close()
  const offline = r => r.players.some(p => p.id === seat.id && !p.online)
  noVotes(await blue.receive('state', offline))
  noVotes(await red.receive('state', offline))
  const offlineVote = await blue.command(vote)
  same(offlineVote.surrenderVotes, [blue.seat.id], 'Vote was not recorded while teammate was offline')
  check(!offlineVote.state.winner, 'Offline seat was excluded from unanimity')
  noVotes(await blue.command(withdraw))

  ally = await enter('Resumed blue ally', { type: 'resume', code: seat.code, token: seat.token })
  battle.ally = ally
  const resumed = await ally.receive('state')
  check(ally.seat.id === seat.id, 'Reconnection did not recover the voting seat')
  same(await blue.receive('state'), resumed, 'Same-side views differ after reconnection')
  noVotes(resumed)
  noVotes(await red.receive('state'))
  const allyVote = await ally.command(vote)
  same(allyVote.surrenderVotes, [seat.id], 'Reconnected seat could not vote')
  same(await blue.receive('state'), allyVote, 'Restored seat vote did not reach its teammate')
  const defeated = await blue.command(vote)
  same(await ally.receive('state'), defeated, 'Teammates disagree on surrender outcome')
  const winner = await red.receive('state', r => !!r.state.winner)
  terminal(defeated, scenario, 'red', 'blue', /主动投降/)
  terminal(winner, scenario, 'red', 'blue', /主动投降/)
  await closeBattle(battle)
  console.log('[PASS] Vote isolation, withdrawal, clock, retained offline seat, rejoin and unanimous surrender')
}

if (import.meta.main) {
  await run('victory.mjs', async () => {
    setStage('Legacy room protocol')
    const legacy = await enter('Legacy host', { type: 'create', name: 'Blue Host', side: 'blue', solo: true })
    check((await legacy.receive('state')).rules === 5, 'Legacy room switched to weighted protocol')
    const ended = await legacy.command(vote)
    check(ended.rules === 5 && ended.state.surrendered === 'blue' && ended.state.winner === 'red', 'Legacy surrender failed')
    await finishRoom(legacy)
    await pointsAndHeadquarters(false)
    await pointsAndHeadquarters(true)
    await voting()
  }, 'Weighted victory and surrender verified')
}
