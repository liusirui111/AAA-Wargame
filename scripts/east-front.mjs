import { check, checkFog, enter, run, setStage } from './smoke.mjs'
import { closeBattle, noVotes, openBattle, same, score, terminal } from './victory.mjs'

const organize = { type: 'army', armyId: 0, action: 'organize' }

function checkMap(map) {
  check(map.name === '东线战争' && map.theater === 'east' && map.width === 96 &&
    map.height === 64 && map.cells.length === 6144 && map.victoryTarget === 70, 'Incorrect eastern map identity or dimensions')
  same(score(map.cells), { total: 100, blue: 50, red: 50 }, 'Eastern victory points are not balanced')
  for (const side of ['blue', 'red']) {
    const headquarters = map.cells.filter(c => c.hq === side)
    check(headquarters.length === 3 && headquarters.every(c => c.terrain === 'town' && c.objective && c.owner === side),
      'Invalid eastern headquarters')
  }
  check(map.cells.every(c => !c.sea || c.terrain === 'river' && !c.road && !c.objective), 'Eastern sea contains playable land')
}

function checkOrganization(room, side) {
  const { state } = room
  const expected = [[], [], []]
  for (const u of state.units.filter(u => u.side === side)) {
    const row = Math.floor(u.at / state.width)
    expected[Math.floor(row * 3 / state.height)].push(u.id)
  }
  const actual = (state.armies ?? []).map(a => ({ id: a.id, members: [...a.members].sort() }))
  same(actual, expected.flatMap((ids, i) => ids.length ? [{ id: i + 1, members: ids.sort() }] : []),
    'Eastern armies do not follow north, center and south bands')
  check(state.armies?.every(a => a.side === side), 'Opponent organization leaked')
}

async function exercise() {
  setStage('Load official eastern scenario')
  const { easternFront: scenario } = await import('../web/src/east.ts')
  checkMap(scenario)
  check(scenario.units.length <= 64 && ['blue', 'red'].every(side => scenario.units.some(u => u.side === side)),
    'Eastern deployment has an invalid force count')

  setStage('Eastern opening and private organization')
  const battle = await openBattle(scenario, { teammate: true })
  const { blue, red, opening, enemy } = battle
  let { ally } = battle
  checkMap(opening.state)
  same(enemy.state.cells, opening.state.cells, 'Sides disagree on eastern map or objective ownership')
  for (const [frame, side] of [[opening, 'blue'], [enemy, 'red']]) {
    check(frame.state.units.filter(u => u.side === side).length === scenario.units.filter(u => u.side === side).length,
      'A side lost part of its deployment at opening')
    check(scenario.units.some(u => u.side !== side && !frame.state.visible[u.at]), 'Eastern opening has no hidden enemy units')
  }

  // 用非房主指令验证同侧共享；红方用相同槽号按自己的部署编组。
  const organized = await ally.command(organize)
  checkOrganization(organized, 'blue')
  same(await blue.receive('state'), organized, 'Blue teammates did not share eastern organization')
  await ally.rejectCommand(organize, /already organized/i)
  const redArmy = await red.command(organize)
  checkOrganization(redArmy, 'red')
  check(ally.queue.length === 0 && blue.queue.length === 0, 'Red organization triggered an update for the opponent')
  blue.send({ type: 'speed', speed: 0 })
  const shared = await blue.receive('state')
  same(await ally.receive('state'), shared, 'Blue organization changed after an opposing command')
  const redView = await red.receive('state')
  same(redView.state.armies, redArmy.state.armies, 'Red organization was overwritten by another side')
  for (const [frame, side] of [[shared, 'blue'], [redView, 'red']]) {
    checkFog(frame, side, scenario)
    checkOrganization(frame, side)
  }
  console.log('[PASS] Official 96x64 eastern map, 100 points, six headquarters and private row-based armies')

  setStage('Eastern reconnect and active surrender')
  const seat = ally.seat
  ally.ws.close()
  const offline = r => r.players.some(p => p.id === seat.id && !p.online)
  const before = await blue.receive('state', offline)
  await red.receive('state', offline)
  ally = await enter('Resumed eastern ally', { type: 'resume', code: seat.code, token: seat.token })
  battle.ally = ally
  const restored = await ally.receive('state')
  check(ally.seat.id === seat.id && restored.players.some(p => p.id === seat.id && p.online), 'Eastern seat did not reconnect')
  same(restored.state, before.state, 'Eastern reconnect changed the side view or armies')
  same(await blue.receive('state'), restored, 'Reconnected teammate did not share the eastern snapshot')
  noVotes(await red.receive('state'))

  const resigned = await red.command({ type: 'surrender', action: 'vote' })
  const won = await blue.receive('state')
  same(await ally.receive('state'), won, 'Eastern teammates disagree on the terminal snapshot')
  terminal(resigned, scenario, 'blue', 'red', /德奥联军主动投降/)
  terminal(won, scenario, 'blue', 'red', /俄军.*胜利/)
  check((won.state.armies ?? []).every(a => a.side === 'blue') &&
    (resigned.state.armies ?? []).every(a => a.side === 'red'), 'Eastern review exposed enemy armies')
  same(score(won.state.cells), { total: 100, blue: 50, red: 50 }, 'Voluntary surrender changed objective ownership')
  await closeBattle(battle)
  console.log('[PASS] Eastern teammate rejoined, red surrendered, terminal review opened and room was removed')
}

await run('east-front.mjs', exercise, 'Eastern front verified')
