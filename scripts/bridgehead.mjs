import { isDeepStrictEqual } from 'node:util'
import { bridgehead as map } from '../web/src/bridgehead.ts'
import { check, checkFog, enter, finishRoom, run, setStage } from './smoke.mjs'

const at = (id) => map.units.find((u) => u.id === id).at
const bridge = at('r1'),
  reserve = at('r2')
const priority = { type: 'army', armyId: 2, action: 'focus-fire', line: [reserve] }
const ownShots = (room, side) => {
  const state = room.state
  checkFog(room, side, map)
  const positions = new Set(map.units.filter((u) => u.side === side).map((u) => u.at))
  const shots = (state.events ?? []).filter((e) => e.from != null)
  check(
    shots.length > 0 && shots.every((e) => positions.has(e.from) && state.visible[e.at]),
    'Foreign or hidden fire event',
  )
  return shots
}
await run(
  'bridgehead.mjs',
  async () => {
    setStage('Opening the bridgehead')
    const host = await enter('Blue commander', {
      type: 'create',
      name: 'Commander',
      side: 'blue',
      scenario: map,
      solo: false,
    })
    await host.receive('state')
    const code = host.seat.code
    const ally = await enter('Blue staff', { type: 'join', name: 'Staff', side: 'blue', code })
    await host.receive('state')
    await ally.receive('state')
    const red = await enter('Red defender', { type: 'join', name: 'Defender', side: 'red', code })
    const [opening, peer, enemy] = await Promise.all([
      host.receive('state'),
      ally.receive('state'),
      red.receive('state'),
    ])
    check(opening.rules === 5 && isDeepStrictEqual(opening, peer), 'Different rules or opening layouts')
    checkFog(opening, 'blue', map)
    checkFog(enemy, 'red', map)
    const b = opening.state.battles.filter((v) => v.at === bridge)
    check(
      b.length === 3 &&
        b.every((v) => v.width === 1 && v.combined) &&
        b.filter((v) => v.flank).length === 2 &&
        b.filter((v) => v.supporting).length === 1,
      'Wrong opening attack',
    )
    const command = async (payload) => {
      const sent = await ally.command(payload)
      const viewed = await host.receive('state')
      check(isDeepStrictEqual(sent, viewed), 'Team did not agree on the priority')
      return sent.state
    }
    setStage('Team priority, private targets and cancellation')
    await command({ type: 'army', armyId: 0, action: 'organize' })
    // 这组专测首轮直射集火，避免八分钟的自动校射占用指定火炮。
    check(opening.state.units.find(u => u.id === 'b3')?.autoBarrage, 'Expected automatic barrage at startup')
    await command({ type: 'tactic', unitId: 'b3', action: 'auto-barrage', target: 0 })
    await ally.rejectCommand({ ...priority, line: [at('r5')] }, /focus target unavailable/i)
    await ally.rejectCommand({ ...priority, line: [at('r7')] }, /focus target unavailable/i)
    await red.rejectCommand(priority, /invalid army order/i)
    const assault = await command({ type: 'army', armyId: 2, action: 'doctrine-assault' })
    check(assault.battles.find((v) => v.unitId === 'b2')?.power === 162, 'Missing flank and assault firepower')
    const marked = await command(priority)
    check(
      marked.armies.find((a) => a.id === 2)?.fireAt === reserve &&
        marked.battles.find((b) => b.unitId === 'b3')?.at === reserve,
      'Gun did not redirect fire',
    )
    check(
      marked.battles.filter((v) => v.at === bridge).length === 2 && marked.battles.every((v) => !v.combined),
      'Combined arms applied to a split attack',
    )
    const cleared = await command({ type: 'army', armyId: 2, action: 'clear-focus' })
    check(
      cleared.armies.every((a) => a.fireAt == null) && cleared.battles.every((b) => b.at === bridge),
      'Default targeting did not resume',
    )
    await command(priority)
    console.log('[PASS] Combined arms, frontage, flanking and shared priority')
    setStage('First live volley')
    host.send({ type: 'speed', speed: 4 })
    const receive = (client) => client.receive('state', (r) => r.state.minute >= 5, 12000)
    const [blue, staff, opponent] = await Promise.all([receive(host), receive(ally), receive(red)])
    check(isDeepStrictEqual(blue, staff), 'Different volley on teammate screen')
    check(
      !opponent.state.armies?.length && !opponent.state.events?.some((e) => e.text.includes('优先集火')),
      'Priority or plan disclosed to opponent',
    )
    check(
      ownShots(blue, 'blue').some((e) => e.from === at('b3') && e.at === reserve),
      'Fire report disagrees with the selected target',
    )
    ownShots(opponent, 'red')
    const defender = opponent.state.units.find((u) => u.id === 'r2')
    check(defender?.hp < 100 && defender?.disruption > 0, 'Priority did not inflict damage and pressure')
    console.log('[PASS] Authorized shot coordinates, opposing fog and real damage')
    await red.leave()
    await ally.leave()
    await finishRoom(host)
  },
  'V5 bridgehead verified',
)
