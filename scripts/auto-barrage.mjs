import { isDeepStrictEqual } from 'node:util'
import { check, checkFog, enter, finishRoom, run, setStage } from './smoke.mjs'

const width = 20
const height = 10
const at = (x, y) => width * y + x
const gun = 'blue-gun'
const manualGun = 'blue-manual'
const scout = 'blue-scout'
const guard = 'blue-guard'
const target = 'red-target'
const gunAt = at(4, 2)
const targetAt = at(8, 2)

function fixture({ blind = false, friendly = false } = {}) {
  const cells = Array.from({ length: width * height }, () => ({ terrain: 'plain' }))
  cells[at(1, 7)] = { terrain: 'town', objective: true, owner: 'blue' }
  cells[at(18, 8)] = { terrain: 'town', objective: true, owner: 'red' }
  cells[at(14, 4)] = { terrain: 'town', objective: true }
  const units = [
    [gun, 'blue', 'artillery', gunAt],
    [manualGun, 'blue', 'artillery', at(3, 8)],
    [scout, 'blue', 'cavalry', blind ? at(8, 6) : at(8, 0)],
    [guard, 'blue', 'infantry', friendly ? at(9, 2) : at(1, 7)],
    [target, 'red', 'infantry', targetAt],
    ['red-watch', 'red', 'infantry', at(4, 0)],
    ['red-reserve', 'red', 'infantry', at(18, 8)],
  ].map(([id, side, kind, position]) => ({
    id, side, kind, name: `Drill ${id}`, at: position,
    hp: 100, morale: 100, supply: 100, path: null, progress: 0, fighting: false,
  }))
  return { name: 'Battery exercise', width, height, cells, units }
}

function unit(room, id = gun) {
  const found = room.state.units.find(u => u.id === id)
  check(found, 'Expected friendly unit is missing')
  return found
}

const toggle = (unitId, enabled) => ({ type: 'tactic', action: 'auto-barrage', unitId, target: enabled ? 1 : 0 })
const tactic = (unitId, action, target) => ({ type: 'tactic', action, unitId, target })
const army = (armyId, action, fields = {}) => ({ type: 'army', armyId, action, ...fields })

async function openRoom(options) {
  const scenario = fixture(options)
  const blue = await enter('Blue battery', { type: 'create', name: 'Blue Battery', side: 'blue', solo: false, scenario })
  await blue.receive('state')
  const red = await enter('Red observer', { type: 'join', name: 'Red Observer', side: 'red', code: blue.seat.code })
  const [opening, enemy] = await Promise.all([blue.receive('state'), red.receive('state')])
  checkFog(opening, 'blue', scenario)
  verifyRed(enemy)
  check(opening.speed === 0 && opening.state.minute === 0 &&
    [gun, manualGun].every(id => unit(opening, id).autoBarrage === true && !unit(opening, id).autoAim) &&
    [guard, scout].every(id => !unit(opening, id).autoBarrage), 'Only artillery should start with automatic fire enabled')

  function verifyRed(room) {
    checkFog(room, 'red', scenario)
    check(room.state.units.filter(u => u.side === 'blue').every(u => !u.autoBarrage && !u.autoAim),
      'Automatic fire state leaked to the opponent')
  }

  // 两端同一帧分别读取，敌方只用来核对自身兵力和公开时间。
  async function frame(speed, match = () => true) {
    blue.send({ type: 'speed', speed })
    const own = await blue.receive('state', r => r.speed === speed && match(r), 20_000)
    const enemy = await red.receive('state', r => {
      verifyRed(r)
      return r.speed === speed && r.state.minute === own.state.minute
    }, 20_000)
    return [own, enemy]
  }

  async function close() {
    await red.leave()
    await blue.receive('state', r => r.players.length === 1)
    await finishRoom(blue)
  }

  return { blue, red, opening, enemy, frame, close }
}

function preparing(room) {
  const battery = unit(room)
  return battery.stance === 'barrage' && battery.autoAim === true
}

async function mainFlow() {
  setStage('Automatic fire controls')
  const { blue, red, opening, enemy, frame, close } = await openRoom()
  check(opening.state.visible[targetAt] && enemy.state.units.some(u => u.side === 'blue' && u.at === gunAt),
    'Fixture needs a visible target and an opposing observer of the battery')
  await blue.rejectCommand(toggle(guard, true), /^wrong unit kind$/i)
  await red.rejectCommand(toggle(gun, true), /your unit/i)
  const all = enabled => army(0, enabled ? 'fire-on' : 'fire-off', { unitIds: [gun, manualGun] })
  for (const enabled of [false, true, false]) {
    const changed = await blue.command(all(enabled))
    check([gun, manualGun].every(id => !!unit(changed, id).autoBarrage === enabled),
      'Global fire switch did not update both batteries')
  }
  await blue.command(toggle(gun, true))
  const retreat = at(3, 2)
  await blue.command(tactic(gun, 'withdraw', retreat))
  const [withdrawing] = await frame(4, r => r.state.minute >= 4)
  check(unit(withdrawing).stance === 'withdraw' && unit(withdrawing).path?.at(-1) === retreat &&
    unit(withdrawing).progress > 0 && !preparing(withdrawing), 'Automatic fire interrupted a withdrawal')
  await frame(0)
  await blue.command(tactic(gun, 'cancel', -1))
  await blue.command(toggle(gun, false))

  await blue.command(army(2, 'form', { unitIds: [guard] }))
  await blue.rejectCommand(army(2, 'fire-on'), /^wrong unit kind$/i)
  const march = await blue.command(army(1, 'attack', { unitIds: [gun], line: [at(12, 2)] }))
  const plan = march.state.armies.find(a => a.id === 1)
  check(!unit(march).autoBarrage && !unit(march, manualGun).autoBarrage, 'Formation reset manually disabled fire')
  check(unit(march).path?.length, 'Army fixture did not assign a moving battery')
  const enabled = await blue.command(army(1, 'fire-on'))
  check(unit(enabled).autoBarrage && !unit(enabled, manualGun).autoBarrage &&
    isDeepStrictEqual(enabled.state.armies.find(a => a.id === 1), plan) &&
    isDeepStrictEqual(unit(enabled).path, unit(march).path), 'Army fire switch changed a route, plan or unrelated gun')
  check(red.queue.length === 0, 'Private fire command was sent to the opponent')
  const [moving] = await frame(4, r => r.state.minute > enabled.state.minute)
  check(!unit(moving, manualGun).autoBarrage, 'Unrelated battery re-enabled after a clock tick')
  check(unit(moving).path?.length && unit(moving).progress > 0 && !preparing(moving),
    'Automatic fire interrupted a march')
  await frame(0)
  await blue.command(army(1, 'clear'))

  setStage('Automatic preparation and damage')
  const [aimed] = await frame(4, preparing)
  const battery = unit(aimed)
  check(battery.aim === targetAt && battery.supply === 75 && battery.readyAt - battery.until === 52 &&
    battery.until > aimed.state.minute && battery.until <= aimed.state.minute + 8,
    'Automatic mission has the wrong aim, supply cost or timing')
  const [landed, struck] = await frame(8, r => r.state.minute >= battery.until)
  check(!unit(landed).autoAim && unit(landed).autoBarrage && unit(struck, target).hp < 100,
    'Visible fourth-hex target did not take automatic barrage damage')
  console.log('[PASS] Retreat and army movement continued, then automatic fire hit a visible target')

  setStage('Cancel automatic mission and preserve manual fire')
  await frame(8, r => r.state.minute >= battery.readyAt && preparing(r))
  const [paused, beforeCancel] = await frame(0)
  const pending = unit(paused)
  check(pending.autoAim && pending.until > paused.state.minute, 'Second automatic mission was not pending')
  const disabled = await blue.command(army(1, 'fire-off'))
  const stopped = unit(disabled)
  check(!stopped.autoBarrage && !stopped.autoAim && stopped.stance !== 'barrage' &&
    stopped.supply === pending.supply && stopped.readyAt === pending.readyAt, 'Disabling refunded or kept an automatic mission')
  await blue.command(toggle(manualGun, true))
  const manual = await blue.command(tactic(manualGun, 'barrage', at(5, 8)))
  const { autoBarrage: manualWasEnabled, ...manualBefore } = unit(manual, manualGun)
  const manualOff = await blue.command(toggle(manualGun, false))
  const { autoBarrage: manualStillEnabled, ...manualAfter } = unit(manualOff, manualGun)
  check(manualWasEnabled && !manualStillEnabled && manualBefore.stance === 'barrage' &&
    !manualBefore.autoAim && isDeepStrictEqual(manualAfter, manualBefore), 'Disabling automatic fire changed a manual barrage')
  const [, afterCancel] = await frame(8, r => r.state.minute >= pending.until)
  check(unit(afterCancel, target).hp === unit(beforeCancel, target).hp, 'Cancelled automatic barrage still landed')
  await close()
  console.log('[PASS] Group fire-off cancelled auto preparation without refund, individual fire-off preserved manual fire')
}

async function safetyFlow() {
  setStage('Fog and impact recheck')
  const hidden = await openRoom({ blind: true })
  check(!hidden.opening.state.visible[targetAt], 'Target should open in fog')
  const [blind] = await hidden.frame(4, r => r.state.minute >= 4)
  check(!preparing(blind) && !unit(blind).readyAt && unit(blind).supply === 100, 'A hidden target started automatic fire')
  await hidden.frame(0)
  const spotted = await hidden.blue.command(tactic(scout, 'scout', -1))
  check(spotted.state.visible[targetAt], 'Scout did not reveal the target')
  await hidden.frame(4, preparing)
  const [pending] = await hidden.frame(0)
  check(preparing(pending), 'Automatic mission completed before the visibility check')
  const concealed = await hidden.blue.command(tactic(scout, 'cancel', -1))
  check(!concealed.state.visible[targetAt], 'Cancelling scouting did not hide the target')
  const [aborted, enemy] = await hidden.frame(8, r => r.state.minute >= unit(pending).until)
  check(!unit(aborted).autoAim && unit(enemy, target).hp === 100, 'Automatic fire landed after contact was lost')
  await hidden.close()

  setStage('Friendly splash protection')
  const protectedRoom = await openRoom({ friendly: true })
  const [protectedFrame] = await protectedRoom.frame(4, r => r.state.minute >= 4)
  check(protectedFrame.state.visible[targetAt] && unit(protectedFrame, guard).at === at(9, 2) &&
    unit(protectedFrame).autoBarrage && !unit(protectedFrame).autoAim && !unit(protectedFrame).readyAt,
    'Automatic fire selected a target next to a friendly unit')
  await protectedRoom.close()
  console.log('[PASS] Automatic fire respects fog at aim and impact, and excludes targets adjacent to friendlies')
}

await run('auto-barrage.mjs', async () => {
  await mainFlow()
  await safetyFlow()
}, 'Automatic barrage verified')
