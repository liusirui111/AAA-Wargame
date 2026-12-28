import { setTimeout as sleep } from 'node:timers/promises'
import { check, checkFog, enter, finishRoom, run, setStage } from './smoke.mjs'

const campaignTimeout = 180_000

function findCentralBridge(scenario) {
  const bridges = scenario.cells
    .map((cell, index) => ({ cell, index }))
    .filter(({ cell }) => cell.terrain === 'bridge' && cell.objective)
  check(bridges.length > 0, 'No objective bridge in scenario')
  const centerX = (scenario.width - 1) / 2
  const centerY = (scenario.height - 1) / 2
  return bridges.reduce((best, item) => {
    const distance = bridge => Math.abs(bridge.index % scenario.width - centerX) +
      Math.abs(Math.floor(bridge.index / scenario.width) - centerY)
    return distance(item) < distance(best) ? item : best
  })
}

function chooseCavalry(state, bridgeIndex) {
  const bridgeX = bridgeIndex % state.width
  const bridgeY = Math.floor(bridgeIndex / state.width)
  const distance = unit => Math.abs(unit.at % state.width - bridgeX) +
    Math.abs(Math.floor(unit.at / state.width) - bridgeY)
  const cavalry = state.units
    .filter(unit => unit.side === 'blue' && unit.kind === 'cavalry')
    .sort((a, b) => distance(a) - distance(b))[0]
  check(cavalry, 'No blue cavalry in scenario')
  return cavalry
}

async function runCampaign(scenario) {
  setStage('Create solo room')
  const client = await enter('Campaign', { type: 'create', name: 'PlaythroughBlue', side: 'blue', solo: true })
  const initial = await client.receive('state')
  check(initial.solo && initial.speed === 0 && initial.state.minute === 0, 'Invalid initial solo room')
  check(initial.state.events?.length > 0, 'Initial event is missing')
  checkFog(initial, 'blue', scenario)

  setStage('Order cavalry to central bridge')
  const bridge = findCentralBridge(initial.state)
  const cavalry = chooseCavalry(initial.state, bridge.index)
  const ordered = await client.command({ type: 'order', unitId: cavalry.id, target: bridge.index })
  const mounted = ordered.state.units.find(unit => unit.id === cavalry.id)
  check(mounted?.path?.at(-1) === bridge.index && mounted.progress === 0, 'Cavalry bridge order was not accepted')
  console.log(`[PASS] Cavalry ordered to objective bridge at cell ${bridge.index}`)

  setStage('Run campaign at 8x')
  client.send({ type: 'speed', speed: 8 })
  let frame = await client.receive('state')
  check(frame.speed === 8 && frame.state.minute === 0, 'Campaign did not start at 8x')
  const deadline = performance.now() + campaignTimeout
  while (!frame.state.winner) {
    const remaining = deadline - performance.now()
    check(remaining > 0, 'Campaign did not reach an outcome before timeout')
    const next = await client.receive('state', undefined, Math.min(8_000, remaining))
    const elapsed = next.state.minute - frame.state.minute
    if (next.state.winner) {
      check(next.speed === 0 && elapsed >= 1 && elapsed <= 8, 'Invalid final tick')
    } else {
      check(next.speed === 8 && elapsed === 8, 'Campaign did not advance eight minutes per tick')
      checkFog(next, 'blue', scenario)
    }
    frame = next
  }

  const { state } = frame
  const { winner, minute } = state
  check(['blue', 'red', 'draw'].includes(winner), 'Invalid winner')
  check(state.events?.some(e => e.minute === minute && /\p{Script=Han}/u.test(e.text)), 'Terminal Chinese battle report is missing')
  console.log(`[PASS] Outcome reached: ${winner} at minute ${minute}`)

  setStage('Verify terminal review and stop')
  check(state.visible == null ||
    (state.visible.length === state.cells.length && state.visible.every(v => v === true)), 'Terminal review did not open the entire map')
  check(!state.contacts?.length, 'Stale contacts remained in terminal review')
  for (const u of state.units) {
    const original = scenario.units.find(start => start.id === u.id && start.side === u.side)
    const recruited = /^m[a-z0-9]+_[a-z0-9]+_[A-Z2-7]{26}_\d+$/.test(u.id) &&
      /^新编步兵第\d+旅$/.test(u.name) && u.kind === 'infantry'
    check(original ? u.name === original.name : recruited, 'Terminal review did not restore unit identity')
  }
  if (winner === 'draw') {
    check(state.units.length === 0, 'Draw still has surviving units')
  } else if (state.holdMinutes >= 120) {
    check(state.holdSide === winner, 'Winner does not hold the objectives')
  } else {
    check(state.units.length > 0 && state.units.every(u => u.side === winner), 'Elimination outcome disagrees with survivors')
  }
  await sleep(1_100)
  while (client.queue.length) {
    const message = JSON.parse(client.queue.shift())
    check(message.type === 'state' && message.speed === 0 && message.state.minute === minute &&
      message.state.winner === winner, 'Terminal state continued advancing or winner changed')
  }
  client.send({ type: 'speed', speed: 8 })
  await client.expectError(/^game over$/i)
  console.log('[PASS] Full-map terminal review and stopped clock')

  setStage('Remove campaign room')
  await finishRoom(client)
  console.log('[PASS] Campaign room removed')
}

await run('playthrough.mjs', runCampaign, 'Full solo campaign completed')
