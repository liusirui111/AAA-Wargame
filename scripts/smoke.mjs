import { setTimeout as sleep } from 'node:timers/promises'
import { isDeepStrictEqual } from 'node:util'

const timeout = 8_000
const sockets = new Set()
const seats = new Map()
let endpoint
let stage = 'Arguments'

// 只输出脚本定义的诊断，不回显请求、服务端原文或含凭据的异常。
class Failure extends Error {}
export function check(ok, message) {
  if (!ok) throw new Failure(message)
}

export function setStage(name) {
  stage = name
}

function report(where, error) {
  console.error(`[FAIL] ${where}: ${error instanceof Failure ? error.message : 'Unexpected protocol or transport failure'}`)
  process.exitCode = 1
}

function baseURL(script) {
  const usage = `Usage: node scripts/${script} http://127.0.0.1:19146/`
  check(process.argv.length === 3 && URL.canParse(process.argv[2]), usage)
  const url = new URL(process.argv[2])
  check(['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash, usage)
  if (!url.pathname.endsWith('/')) url.pathname += '/'
  return url
}

async function getJSON(base, path) {
  stage = `GET ${path}`
  const response = await fetch(new URL(path, base), { signal: AbortSignal.timeout(timeout), redirect: 'error' })
  check(response.status === 200, `HTTP ${response.status}`)
  check(response.headers.get('content-type')?.startsWith('application/json'), 'Expected JSON content type')
  return response.json()
}

class Client {
  queue = []
  closed = false
  requestId = 0

  constructor(label, hello) {
    this.label = label
    const ws = new WebSocket(endpoint)
    this.ws = ws
    sockets.add(ws)
    ws.onopen = () => this.send(hello)
    ws.onmessage = ({ data }) => {
      this.queue.push(data)
      this.wake?.()
    }
    ws.onerror = () => {
      this.failed = true
      this.wake?.()
    }
    ws.onclose = () => {
      sockets.delete(ws)
      this.closed = true
      this.wake?.()
    }
  }

  send(message) {
    check(this.ws.readyState === WebSocket.OPEN, `${this.label} is not connected`)
    this.ws.send(JSON.stringify(message))
  }

  // 每条连接只有一个读取者。先缓存消息，避免漏掉紧跟欢迎包的初始快照。
  async until(read, expected, waitMs = timeout) {
    const end = performance.now() + waitMs
    while (true) {
      const result = read()
      if (result) return result
      const remaining = end - performance.now()
      check(!this.failed && !this.closed, `${this.label} disconnected before ${expected}`)
      check(remaining > 0, `${this.label} timed out waiting for ${expected}`)
      await new Promise(resolve => {
        const timer = setTimeout(resolve, remaining)
        this.wake = () => {
          clearTimeout(timer)
          resolve()
        }
      })
      this.wake = undefined
    }
  }

  receive(type, match = () => true, waitMs = timeout) {
    return this.until(() => {
      while (this.queue.length) {
        const msg = JSON.parse(this.queue.shift())
        if (msg.type === 'welcome') {
          check([msg.id, msg.code, msg.token].every(v => typeof v === 'string' && v.length), 'Incomplete welcome')
          this.seat = msg
          seats.set(msg.id, this)
          check(msg.token !== msg.id && msg.token !== msg.code, 'Private field reused as public identifier')
        }
        if (msg.type === 'error' && msg.message === 'too many requests') throw new Failure('Request rate limited')
        check(msg.type === type, `${this.label} received an unexpected reply while waiting for ${type}`)
        if (type === 'state') {
          check(msg.code === this.seat.code && msg.hostId && msg.state && Array.isArray(msg.players), 'Invalid room snapshot')
          check(!('token' in msg) && msg.players.every(p => !('token' in p) && !('digest' in p)), 'Private field in public snapshot')
          check(!('intel' in msg.state), 'Internal intelligence in received snapshot')
          check((msg.state.events ?? []).every(e => !e.audience), 'Private event metadata in received snapshot')
        }
        if (match(msg)) return msg
      }
    }, type, waitMs)
  }

  async expectError(reason, requestId) {
    const reply = await this.receive('error')
    const { message } = reply
    check(reply.requestId === requestId, 'Rejection did not match request')
    check(typeof message === 'string' && /^[ -~]+$/.test(message) && reason.test(message), `${this.label} returned the wrong rejection`)
    return message
  }

  async command(command) {
    const requestId = ++this.requestId
    this.send({ ...command, requestId })
    const snapshot = await this.receive('state')
    const ack = await this.receive('ack')
    check(ack.requestId === requestId && !('state' in ack), 'Invalid command receipt')
    return snapshot
  }

  rejectCommand(command, reason) {
    const requestId = ++this.requestId
    this.send({ ...command, requestId })
    return this.expectError(reason, requestId)
  }

  async leave() {
    this.send({ type: 'leave' })
    await this.until(() => {
      while (this.queue.length) {
        const reply = JSON.parse(this.queue.shift())
        check(reply.type === 'state' ||
          (['ack', 'error'].includes(reply.type) && reply.requestId > 0 && reply.requestId <= this.requestId),
        'Unexpected reply during leave')
      }
      return this.closed
    }, 'leave confirmation')
    seats.delete(this.seat.id)
  }
}

export async function enter(label, hello) {
  const client = new Client(label, hello)
  const seat = await client.receive('welcome')
  check(!hello.code || hello.code === seat.code, 'Wrong room code')
  return client
}

function resume({ code, token }) {
  return { type: 'resume', code, token }
}

async function rejected(label, hello, reason) {
  const probe = new Client(label, hello)
  await probe.expectError(reason)
  probe.ws.close()
}

export async function finishRoom(client) {
  await client.leave()
  await rejected('Removed room', resume(client.seat), /^room not found$/i)
}

function publicView({ code, hostId, solo, speed, players, state }) {
  const { name, width, height, cells, minute, holdSide, holdMinutes, winner } = state
  return { code, hostId, solo, speed, players, name, width, height, cells, minute, holdSide, holdMinutes, winner }
}

// 在同一条广播上比较房间与战局的公开字段；行军路线、视野和战报按阵营分别验收。
async function together(host, guest, match) {
  const first = await host.receive('state', match)
  const second = await guest.receive('state', match)
  check(isDeepStrictEqual(publicView(first), publicView(second)), 'Clients disagree on public room state')
  return [first, second]
}

export function checkFog(room, side, scenario) {
  const { state } = room
  check(Array.isArray(state.visible) && state.visible.length === state.cells.length &&
    state.visible.every(v => typeof v === 'boolean'), 'Invalid visibility mask')
  check(state.visible.includes(false), 'Active battle exposed the whole map')
  const knownEnemies = scenario.units.filter(u => u.side !== side)
  for (const u of state.units) {
    check(state.visible[u.at] === true, 'Unit in an unseen cell')
    if (u.side === side) continue
    check(!knownEnemies.some(known => known.id === u.id || known.name === u.name), 'Real enemy identity in battle snapshot')
    check([25, 50, 75, 100].includes(u.hp), 'Enemy strength is not rounded')
    check(!u.path?.length && !u.progress && !u.supply && !u.morale && !u.stance && !u.general && !u.xp &&
      !u.until && !u.readyAt && !u.cutOff && (u.aim == null || u.aim === 0 || u.aim === -1), 'Enemy orders or exact stats in battle snapshot')
  }
  check((state.musters ?? []).every(m => m.side === side), 'Other side recruitment visible')
  for (const c of state.contacts ?? []) {
    check(Object.keys(c).sort().join(',') === 'at,kind,minute' && state.visible[c.at] === false &&
      Number.isInteger(c.minute) && c.minute >= 0 && c.minute <= state.minute, 'Invalid stale contact')
  }
  for (const event of state.events ?? []) {
    check(!knownEnemies.some(u => u.name && event.text.includes(u.name)), 'Real enemy name in live battle report')
  }
}

function orderFor(map, side) {
  const occupied = new Set(map.units.map(u => u.at))
  for (const u of map.units.filter(unit => unit.side === side)) {
    for (const target of [u.at + 1, u.at - 1]) {
      if (Math.floor(u.at / map.width) !== Math.floor(target / map.width)) continue
      if (!occupied.has(target) && map.cells[target].terrain !== 'river') {
        return { type: 'order', unitId: u.id, target }
      }
    }
  }
  throw new Failure(`No open horizontal neighbor for ${side}`)
}

function unit(room, id) {
  const found = room.state.units.find(u => u.id === id)
  check(found, 'Unit missing from snapshot')
  return found
}

async function multiplayer(map) {
  stage = 'Create and join'
  const host = await enter('Host', { type: 'create', name: 'SmokeBlue', side: 'blue', solo: false })
  const { code, id } = host.seat
  const initial = await host.receive('state')
  check(initial.hostId === id && initial.solo === false && initial.speed === 0 && initial.players.length === 1, 'Invalid new room')
  check(initial.state.minute === 0 && initial.state.name === map.name && isDeepStrictEqual(initial.state.cells, map.cells), 'Wrong default map')
  const guest = await enter('Guest', { type: 'join', code, name: 'SmokeRed', side: 'red' })
  const [joined, joinedRed] = await together(host, guest)
  const redId = guest.seat.id
  check(id !== redId && host.seat.token !== guest.seat.token, 'Seats must be distinct')
  check(joined.hostId === id && joined.players.length === 2 && joined.speed === 0, 'Invalid joined room')
  for (const [playerId, side] of [[id, 'blue'], [redId, 'red']]) {
    check(joined.players.some(p => p.id === playerId && p.side === side && p.online), `Missing online ${side} player`)
  }
  checkFog(joined, 'blue', map)
  checkFog(joinedRed, 'red', map)
  check(!isDeepStrictEqual(joined.state.visible, joinedRed.state.visible), 'Opposing sides received the same vision')
  console.log('[PASS] Default room and opposing sides')

  stage = 'Permissions and paused orders'
  const blue = orderFor(map, 'blue')
  const red = orderFor(map, 'red')
  guest.send({ type: 'speed', speed: 4 })
  await guest.expectError(/^host only$/i)
  host.send({ type: 'speed', speed: -1 })
  await host.expectError(/^invalid speed$/i)
  host.send({ type: 'speed', speed: 33 })
  await host.expectError(/^invalid speed$/i)
  const planned = await host.command(blue)
  const blueUnit = unit(planned, blue.unitId)
  check(blueUnit.path?.at(-1) === blue.target && blueUnit.progress === 0, 'Blue order missing or already moving')
  const unknown = { ...blue, target: -1, unitId: 'smoke-nonexistent-unit' }
  const missing = await guest.rejectCommand(unknown, /unit/i)
  const forbidden = await guest.rejectCommand({ ...blue, target: -1 }, /unit/i)
  check(forbidden === missing, 'Order rejection reveals a real enemy ID')
  const pausedRed = await guest.command(red)
  check(unit(pausedRed, red.unitId).path?.at(-1) === red.target, 'Red order missing')
  await sleep(1_100)
  check(host.queue.length === 0 && guest.queue.length === 0, 'Paused orders caused an opposing update or clock tick')
  const stopped = await guest.command({ ...red, target: -1 })
  const path = unit(stopped, red.unitId).path
  check((path === null || path?.length === 0) && stopped.speed === 0 && stopped.state.minute === 0, 'Stop order failed')
  console.log('[PASS] Speed permissions, unit ownership, paused orders and shared state')

  let minute = 0
  for (const speed of [1, 2, 4, 8]) {
    stage = `${speed}x clock`
    host.send({ type: 'speed', speed })
    const [running, runningRed] = await together(host, guest, r => r.speed === speed)
    check(running.state.minute === minute, 'Clock jumped on speed change')
    if (speed === 1) {
      check(isDeepStrictEqual(unit(planned, blue.unitId), unit(running, blue.unitId)), 'Enemy order changed the blue unit')
      checkFog(running, 'blue', map)
      checkFog(runningRed, 'red', map)
    }
    for (let tick = 0; tick < 2; tick++) {
      const [next] = await together(host, guest, r => r.state.minute !== minute)
      check(next.speed === speed && next.state.minute === minute + speed, 'Wrong game minutes per tick')
      minute = next.state.minute
      check(unit(next, blue.unitId).progress > 0 || unit(next, blue.unitId).at === blue.target, 'Blue unit did not advance')
    }
    if (speed !== 8) {
      host.send({ type: 'speed', speed: 0 })
      const [halted] = await together(host, guest, r => r.speed === 0)
      const elapsed = halted.state.minute - minute
      check(elapsed >= 0 && elapsed % speed === 0, 'Clock jumped on pause')
      minute = halted.state.minute
    }
    console.log(`[PASS] ${speed}x clock and synchronized movement`)
  }

  stage = 'Disconnect and resume'
  host.ws.close()
  const offline = await guest.receive('state', r => r.players.some(p => p.id === id && !p.online))
  check(offline.speed === 0 && offline.hostId === id && offline.state.minute >= minute, 'Host disconnect did not pause')
  await sleep(1_100)
  const back = await enter('Resumed host', resume(host.seat))
  const [restored, restoredRed] = await together(back, guest)
  check(back.seat.id === id && restored.hostId === id && restored.speed === 0, 'Host identity or speed changed')
  check(restored.players.length === 2 && restored.players.some(p => p.id === id && p.online), 'Host seat not restored')
  check(isDeepStrictEqual(restoredRed.state, offline.state), 'Game changed during disconnect')
  checkFog(restored, 'blue', map)
  checkFog(restoredRed, 'red', map)
  console.log('[PASS] Host disconnect, automatic pause and resume')

  stage = 'Leadership transfer and room removal'
  await back.leave()
  const promoted = await guest.receive('state')
  check(promoted.hostId === redId && promoted.players.length === 1 && promoted.players[0].id === redId, 'Host transfer failed')
  check(promoted.speed === 0 && isDeepStrictEqual(promoted.state, restoredRed.state), 'Game changed during host transfer')
  guest.send({ type: 'speed', speed: 1 })
  await guest.receive('state', r => r.speed === 1 && r.state.minute > promoted.state.minute)
  // 房主交接后再测自选倍速，保持前面行军与断线用例的时间顺序。
  for (const speed of [3, 16, 32]) {
    stage = `Custom ${speed}x clock`
    guest.send({ type: 'speed', speed })
    const started = await guest.receive('state', r => r.speed === speed)
    const next = await guest.receive('state', r => r.state.minute > started.state.minute)
    check(next.speed === speed && next.state.minute === started.state.minute + speed, 'Wrong custom clock increment')
  }
  await finishRoom(guest)
  console.log('[PASS] Host transfer, new host controls and multiplayer room removal')
}

function testUnit(id, side, kind, at) {
  return { id, name: `Smoke ${id}`, side, kind, at, hp: 100, morale: 100, supply: 100, path: null, progress: 0, fighting: false }
}

function plainMap(width, height) {
  return Array.from({ length: width * height }, () => ({ terrain: 'plain' }))
}

async function fogBattle() {
  stage = 'Fog fixture and opening visibility'
  const width = 14
  const height = 9
  const at = (x, y) => y * width + x
  const seenAt = at(7, 3)
  const hiddenDestination = at(8, 3)
  const objective = at(2, 6)
  const retreat = at(10, 7)
  const batteryAt = at(2, 0)
  const aim = at(0, 0)
  const cells = plainMap(width, height)
  cells[at(1, 6)] = { terrain: 'town', objective: true, owner: 'blue' }
  cells[at(13, 0)] = { terrain: 'town', objective: true, owner: 'red' }
  cells[objective] = { terrain: 'town', objective: true, name: 'West objective' }
  const units = [
    testUnit('recon', 'blue', 'cavalry', at(3, 3)),
    testUnit('battery', 'blue', 'artillery', batteryAt),
    testUnit('sappers', 'blue', 'infantry', at(1, 5)),
    testUnit('occupier', 'blue', 'infantry', at(1, 6)),
    testUnit('screen', 'blue', 'infantry', at(11, 7)),
    testUnit('cover', 'blue', 'infantry', at(12, 8)),
    testUnit('column', 'red', 'infantry', seenAt),
    testUnit('guard', 'red', 'infantry', at(12, 7)),
  ]
  const scenario = { name: 'Fog exercise', width, height, cells, units }
  const host = await enter('Fog blue', { type: 'create', name: 'FogBlue', side: 'blue', solo: false, scenario })
  await host.receive('state')
  const guest = await enter('Fog red', { type: 'join', name: 'FogRed', side: 'red', code: host.seat.code })
  const [blue, red] = await together(host, guest)
  checkFog(blue, 'blue', scenario)
  checkFog(red, 'red', scenario)
  const enemyAt = (room, side, cell) => room.state.units.find(u => u.side === side && u.at === cell)
  check(blue.state.visible[seenAt] === false && !enemyAt(blue, 'red', seenAt), 'Hidden column visible at opening')
  check(!enemyAt(red, 'blue', at(3, 3)) && !enemyAt(red, 'blue', batteryAt), 'Red team sees hidden blue units')
  check(enemyAt(blue, 'red', at(12, 7)) && enemyAt(red, 'blue', at(11, 7)), 'Adjacent opponents are missing')

  async function tactic(unitId, action, target = -1) {
    const result = await host.command({ type: 'tactic', unitId, action, target })
    check(result.speed === 0 && result.state.minute === 0, 'Tactic advanced paused clock')
    checkFog(result, 'blue', scenario)
    return result
  }

  stage = 'Tactics and scouting'
  await guest.rejectCommand({ type: 'tactic', unitId: 'recon', action: 'cancel', target: -1 }, /unit/i)
  await host.rejectCommand({ type: 'tactic', unitId: 'battery', action: 'scout', target: -1 }, /unit kind/i)
  const scouted = await tactic('recon', 'scout')
  const recon = unit(scouted, 'recon')
  check(recon.stance === 'scout' && recon.until === 45 && recon.supply === 85, 'Scout did not activate or charge supply')
  check(scouted.state.events?.some(e => e.at === recon.at && e.text.includes(recon.name)), 'Own scout event is missing')
  const spotted = enemyAt(scouted, 'red', seenAt)
  check(scouted.state.visible[seenAt] && spotted?.kind === 'infantry', 'Scout did not reveal the enemy column')
  const cancelled = await tactic('recon', 'cancel')
  check(!unit(cancelled, 'recon').stance && !cancelled.state.visible[seenAt] && !enemyAt(cancelled, 'red', seenAt), 'Cancelled scout still exposes the column')
  const contact = (cancelled.state.contacts ?? []).find(c => c.at === seenAt)
  check(contact && contact.kind === 'infantry' && contact.minute === 0, 'Last sighting not retained')

  const dug = unit(await tactic('sappers', 'dig'), 'sappers')
  check(dug.stance === 'dig' && dug.until === 30, 'Entrenchment was not scheduled')
  const shot = await tactic('battery', 'barrage', aim)
  const battery = unit(shot, 'battery')
  check(shot.state.visible[aim] === false && battery.stance === 'barrage' && battery.aim === aim &&
    battery.until === 8 && battery.supply === 75, 'Blind barrage was not scheduled or charged')
  check(unit(shot, 'screen').fighting === true, 'Withdrawal fixture did not start engaged')
  const withdrawal = unit(await tactic('screen', 'withdraw', retreat), 'screen')
  check(withdrawal.stance === 'withdraw' && withdrawal.path?.at(-1) === retreat, 'Withdrawal order was not set')
  console.log('[PASS] Fog and paused scout, cancel, dig, barrage and withdrawal')

  stage = 'Public capture and hidden movement'
  const masked = await host.command({ type: 'order', unitId: 'occupier', target: objective })
  const ordered = await guest.command({ type: 'order', unitId: 'column', target: hiddenDestination })
  check(unit(ordered, 'column').path?.at(-1) === hiddenDestination, 'Hidden red move was not accepted')
  checkFog(ordered, 'red', scenario)
  check(isDeepStrictEqual(ordered.state.events, red.state.events), 'Blue tactics changed red battle reports')
  check(!enemyAt(masked, 'red', seenAt) && !enemyAt(masked, 'red', hiddenDestination), 'Hidden order leaked a unit')
  host.send({ type: 'speed', speed: 8 })
  const moved = await guest.receive('state', room =>
    unit(room, 'column').at === hiddenDestination && room.state.cells[objective].owner === 'blue')
  const capture = await host.receive('state', room => room.state.minute === moved.state.minute)
  check(isDeepStrictEqual(publicView(capture), publicView(moved)), 'Objective update differs between sides')
  check(capture.state.holdSide === 'blue' && capture.state.visible[hiddenDestination] === false, 'Invalid capture or fixture visibility')
  check(capture.state.cells[objective].owner === 'blue' && unit(capture, 'occupier').at === objective, 'Objective was not captured by its occupier')
  check(unit(capture, 'screen').at === retreat, 'Engaged unit did not withdraw')
  const guard = unit(moved, 'guard')
  const projectedGuard = enemyAt(capture, 'red', guard.at)
  check(guard.hp < 100 && projectedGuard?.hp === Math.ceil(guard.hp / 25) * 25, 'Enemy casualty strength was not bucketed')
  check(!enemyAt(capture, 'red', hiddenDestination) &&
    (capture.state.contacts ?? []).some(c => isDeepStrictEqual(c, contact)), 'Hidden motion changed the last sighting')
  checkFog(capture, 'blue', scenario)
  checkFog(moved, 'red', scenario)
  console.log('[PASS] Public capture and concealed enemy movement')

  stage = 'Resume the same fog view'
  host.send({ type: 'speed', speed: 0 })
  const [paused] = await together(host, guest, room => room.speed === 0)
  check((paused.state.contacts ?? []).some(c => isDeepStrictEqual(c, contact)), 'Last sighting missing before resume')
  host.ws.close()
  await guest.receive('state', room => room.players.some(p => p.id === host.seat.id && !p.online))
  const back = await enter('Fog blue resumed', resume(host.seat))
  const [restored] = await together(back, guest)
  check(back.seat.id === host.seat.id && isDeepStrictEqual(restored.state, paused.state), 'Resuming changed the blue intelligence view')

  stage = 'Stale contact expiry'
  back.send({ type: 'speed', speed: 8 })
  const [expired] = await together(back, guest, room => room.state.minute >= contact.minute + 60)
  check(!expired.state.visible[seenAt] && !(expired.state.contacts ?? []).some(c => c.at === seenAt), 'Stale contact did not expire')
  check(unit(expired, 'sappers').stance === 'dig' && !unit(expired, 'battery').stance, 'Scheduled tactics did not settle')
  await back.leave()
  await guest.receive('state', room => room.hostId === guest.seat.id)
  await finishRoom(guest)
  console.log('[PASS] Resumed fog view, expired old contact and removed fog exercise')
}

function customMap() {
  const cells = plainMap(8, 6)
  cells[14] = { terrain: 'town', name: 'AI objective', objective: true }
  const units = [
    testUnit('test-blue', 'blue', 'infantry', 40),
    testUnit('test-red', 'red', 'infantry', 7),
  ]
  return { name: 'Smoke field', width: 8, height: 6, cells, units }
}

async function solo() {
  stage = 'Invalid map'
  const scenario = customMap()
  const hello = { type: 'create', name: 'SmokeSolo', side: 'blue', solo: true, scenario }
  const malformed = { ...scenario, cells: scenario.cells.slice(1) }
  await rejected('Invalid map', { ...hello, scenario: malformed }, /cell count|dimensions/i)
  console.log('[PASS] Malformed map rejected')

  stage = 'Custom map and solo AI'
  const player = await enter('Solo', hello)
  const room = await player.receive('state')
  check(room.solo === true && room.hostId === player.seat.id && room.speed === 0 && room.players.length === 1, 'Wrong solo room')
  for (const key of ['name', 'width', 'height', 'cells']) {
    check(isDeepStrictEqual(room.state[key], scenario[key]), `Uploaded map mismatch in ${key}`)
  }
  check(room.state.units.length === 1 && unit(room, 'test-blue').at === 40, 'Custom opening deployment is incorrect')
  checkFog(room, 'blue', scenario)
  const join = { type: 'join', code: room.code, name: 'SmokeVisitor', side: 'red' }
  await rejected('Solo visitor', join, /^solo room$/i)
  console.log('[PASS] Uploaded custom map and solo room access')
  player.send({ type: 'speed', speed: 8 })
  const acted = await player.receive('state', r => r.state.minute > 0 && r.state.cells[14].owner === 'red')
  check(acted.state.visible[14] === false && acted.state.units.every(u => u.side === 'blue'), 'AI capture exposed the hidden unit')
  check(unit(acted, 'test-blue').at === 40 && !unit(acted, 'test-blue').path?.length, 'AI moved the player unit')
  console.log('[PASS] Hidden AI captured a public objective')
  stage = 'Solo room removal'
  await finishRoom(player)
  console.log('[PASS] Solo room removal')
}

export async function run(script, test, completion) {
  try {
    const base = baseURL(script)
    endpoint = new URL('ws', base)
    endpoint.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:'
    check((await getJSON(base, 'api/health')).ok === true, 'Service unhealthy')
    const map = await getJSON(base, 'api/scenario')
    check(map.cells.length === map.width * map.height && map.units.length >= 2, 'Invalid default scenario')
    console.log('[PASS] Health and default scenario')
    await test(map)
  } catch (error) {
    report(stage, error)
  } finally {
    // 失败时也要退房。断线的房主需先恢复席位，单纯关闭连接会留下存档。
    for (const client of [...seats.values()]) {
      try {
        const current = client.ws.readyState === WebSocket.OPEN ? client : await enter('Cleanup', resume(client.seat))
        await current.leave()
      } catch (error) {
        report('Cleanup', error)
      }
    }
    for (const ws of sockets) ws.close()
  }
  if (!process.exitCode) console.log(`[PASS] ${completion}`)
}

if (import.meta.main) {
  await run('smoke.mjs', async map => {
    await multiplayer(map)
    await fogBattle()
    await solo()
  }, 'All smoke checks completed')
}
