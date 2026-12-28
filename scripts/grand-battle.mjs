import { grandCampaign as map } from '../web/src/grand.ts'
import { check, checkFog, enter, finishRoom, run, setStage } from './smoke.mjs'

const n = (side, state) => state.units.filter((u) => u.side === side).length
const at = (x, y) => (y - 1) * map.width + x - 1
const get = (state, id) => state.units.find((u) => u.id === id)

await run(
  'grand-battle.mjs',
  async () => {
    setStage('Large campaign deployment')
    const blue = await enter('Grand blue', {
      type: 'create',
      name: 'West',
      side: 'blue',
      solo: false,
      scenario: map,
    })
    const opening = await blue.receive('state')
    check(opening.state.width === 84 && opening.state.height === 54, 'Wrong dimensions')
    check(opening.state.cells.filter((c) => c.objective).length === 19, 'Wrong objective count')
    const red = await enter('Grand red', { type: 'join', name: 'East', side: 'red', code: blue.seat.code })
    const [left, right] = await Promise.all([blue.receive('state'), red.receive('state')])
    checkFog(left, 'blue', map)
    checkFog(right, 'red', map)
    check(
      n('blue', left.state) === n('blue', map) && n('red', right.state) === n('red', map),
      'Loss of friendly formations',
    )
    check(
      left.state.visible[at(5, 37)] && left.state.visible[at(4, 37)] && !left.state.visible[at(3, 37)],
      'Town observation radius is wrong',
    )
    check(!right.state.visible[at(5, 37)], 'Red has blue town observation')
    console.log('[PASS] 84x54, 19 objectives, two private views, one-ring town observation')
    setStage('Enlistment and generals')
    const muster = { type: 'tactic', action: 'recruit', unitId: 'town', target: at(5, 37) }
    const plan = await blue.command(muster)
    check(
      plan.state.musters?.[0]?.until === 45 && plan.state.musters[0].readyAt === 180,
      'Muster not scheduled',
    )
    await blue.rejectCommand(muster, /already recruiting/i)
    await red.rejectCommand(muster, /not your town/i)
    const order = { type: 'tactic', action: 'appoint', unitId: 'b7', target: 1 }
    const command = await blue.command(order)
    check(get(command.state, 'b7')?.general === 1, 'Appointment failed')
    await red.rejectCommand(order, /your unit/i)
    const march = await blue.command({ type: 'order', unitId: 'b7', target: at(40, 28) })
    check(get(march.state, 'b7').path?.at(-1) === at(40, 28), 'Bridge order failed')
    blue.send({ type: 'speed', speed: 4 })
    const fighting = await blue.receive('state', (r) => r.state.minute >= 36, 16000)
    const veteran = get(fighting.state, 'b7')
    check(veteran?.xp >= 25 && veteran.general === 1, 'Bridge combat did not grant an experience rank')
    const [deployed, opponent] = await Promise.all([
      blue.receive('state', (r) => r.state.minute >= 45, 16000),
      red.receive('state', (r) => r.state.minute >= 45, 16000),
    ])
    checkFog(deployed, 'blue', map)
    checkFog(opponent, 'red', map)
    check(deployed.state.musters?.[0]?.until === 0, 'Trainees not deployed')
    const rookies = deployed.state.units.filter((u) => u.side === 'blue' && !get(map, u.id))
    check(
      rookies.length === 1 && rookies[0].at === at(5, 37) && rookies[0].hp === 70,
      'Unexpected reinforcements',
    )

    check(
      !opponent.state.musters?.length && !opponent.state.units.some((u) => u.id === rookies[0].id),
      'Recruitment leaked',
    )
    console.log('[PASS] Enlistment, ownership, commission, bridge battle, combat XP and private reinforcements')
    setStage('Large campaign teardown')
    await red.leave()
    await finishRoom(blue)
  },
  'Grand campaign verified',
)
