import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'

const started = performance.now()
const cutoff = setTimeout(() => {
  console.error('[FAIL] Fog fairness exceeded the time limit')
  process.exit(1)
}, 44_000)
cutoff.unref()
const players = []
let deadline = started + 36_000
let endpoint

function socketURL() {
  const usage = 'Usage: node scripts/fog-fairness.mjs http://127.0.0.1:19146/'
  assert(process.argv.length === 3 && URL.canParse(process.argv[2]), usage)
  const url = new URL(process.argv[2])
  assert(['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash, usage)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  if (!url.pathname.endsWith('/')) url.pathname += '/'
  return new URL('ws', url)
}

// 两条横线相距六行。各方骑兵能看到对面的步兵，步兵看不到三格外的骑兵。
const width = 10
const height = 10
const lines = {
  blue: { horse: 13, retreat: 12, target: 16, destination: 17 },
  red: { horse: 76, retreat: 77, target: 73, destination: 72 },
}
const cells = Array.from({ length: width * height }, () => ({ terrain: 'plain' }))
const units = []
for (const [side, line] of Object.entries(lines)) {
  cells[line.retreat] = { terrain: 'trench', objective: true, owner: side }
  cells[line.destination] = { terrain: 'forest' }
  const enemy = side === 'blue' ? 'red' : 'blue'
  for (const [army, kind, at] of [[side, 'cavalry', line.horse], [enemy, 'infantry', line.target]]) {
    const id = army + '_' + kind
    units.push({ id, name: 'Private_' + id, side: army, kind, at, hp: 100, morale: 100, supply: 100 })
  }
}
const scenario = { name: 'Fog fairness', width, height, cells, units }

// 旧版演习的计时如下。
// 骑兵进入战壕耗时二十一分钟，步兵走平原耗时二十四分钟。第八十分钟恰好过期。
// 现骑兵第 28 分钟进入战壕。步兵改走林地，第 36 分钟才离开目击格，确保撤离发生在雾中。
const lastSeen = 27
const expires = lastSeen + 60

function verifyView(state, side) {
  const line = lines[side]
  const enemy = side === 'blue' ? 'red' : 'blue'
  const minute = state.minute
  const live = minute <= lastSeen
  const label = `${side} at minute ${minute}`
  assert.equal(state.winner, '', label)
  assert.equal(state.holdSide, '', label)
  assert.equal(state.holdMinutes, 0, label)
  assert.deepEqual(state.cells, cells, label)
  assert(!('intel' in state), `Private intelligence in ${label}`)
  assert.equal(state.visible.length, cells.length, label)
  assert(state.visible.every(value => typeof value === 'boolean'), label)
  assert.equal(state.visible[line.target], live, label)
  assert.equal(state.visible[line.destination], false, label)
  assert.equal(state.visible[lines[enemy].horse], false, label)
  const own = state.units.filter(unit => unit.side === side)
  assert.equal(own.length, 2, label)
  for (const unit of own) {
    assert.equal(unit.fighting, false, label)
    assert.equal(unit.hp, 100, label)
    assert.equal(state.visible[unit.at], true, label)
  }
  const horse = own.find(unit => unit.id === side + '_cavalry')
  const foot = own.find(unit => unit.id === side + '_infantry')
  assert.equal(horse?.at, live ? line.horse : line.retreat, label)
  assert.equal(foot?.at, minute < 36 ? lines[enemy].target : lines[enemy].destination, label)

  const contacts = state.units.filter(unit => unit.side !== side)
  assert.equal(contacts.length, live ? 1 : 0, label)
  if (live) {
    const [unit] = contacts
    assert.equal(unit.side, enemy, label)
    assert.equal(unit.kind, 'infantry', label)
    assert.equal(unit.at, line.target, label)
    assert.equal(unit.hp, 100, label)
    assert(!unit.name && !unit.path?.length && !unit.progress && !unit.supply && !unit.morale, label)
  }
  const snapshot = JSON.stringify(state)
  for (const unit of units.filter(unit => unit.side === enemy)) {
    assert(!snapshot.includes(unit.id), `Enemy identity in ${label}`)
  }
  const memory = !live && minute < expires ? [{ at: line.target, kind: 'infantry', minute: lastSeen }] : []
  assert.deepEqual(state.contacts ?? [], memory, `Incorrect contact history for ${label}`)
}

class Player {
  constructor(name, side) {
    this.name = name
    this.side = side
    players.push(this)
  }

  send(message) {
    this.ws.send(JSON.stringify(message))
  }

  async connect(hello) {
    const ws = new WebSocket(endpoint)
    this.ws = ws
    this.queue = []
    ws.onopen = () => this.send(hello)
    ws.onmessage = event => this.queue.push(event.data)
    const welcome = await this.receive('welcome')
    assert(welcome.code && welcome.token && welcome.id, 'Incomplete welcome')
    if (this.seat) assert.equal(welcome.id, this.seat.id, 'Seat changed on resume')
    this.seat = welcome
    if (hello.code) assert.equal(welcome.code, hello.code, 'Room changed')
  }

  async receive(type) {
    const limit = Math.min(deadline, performance.now() + 5_000)
    while (!this.queue.length) {
      assert(this.ws.readyState < WebSocket.CLOSING, `${this.name} disconnected awaiting ${type}`)
      assert(performance.now() < limit, `${this.name} timed out awaiting ${type}`)
      await sleep(15)
    }
    const message = JSON.parse(this.queue.shift())
    if (message.type === 'error') throw new Error(`${this.name} request failed: ${message.message}`)
    assert.equal(message.type, type, this.name)
    return message
  }

  async view(match) {
    while (performance.now() < deadline) {
      const room = await this.receive('state')
      assert.equal(room.code, this.seat.code, 'Unexpected room')
      verifyView(room.state, this.side)
      if (match(room)) return room.state
    }
    throw new Error(`${this.name} timed out waiting for the expected view`)
  }

  async close(leave) {
    if (leave) this.send({ type: 'leave' })
    else this.ws.close()
    while (this.ws.readyState !== WebSocket.CLOSED) {
      assert(performance.now() < deadline, `${this.name} close timed out`)
      await sleep(15)
    }
    if (leave) assert(this.queue.every(raw => JSON.parse(raw).type === 'state'), 'Leave rejected')
  }

  async resume() {
    const { code, token } = this.seat
    await this.connect({ type: 'resume', code, token })
  }

  async leave() {
    if (!this.seat) return this.ws.close()
    if (this.ws.readyState !== WebSocket.OPEN) await this.resume()
    await this.close(true)
  }
}

async function together(match) {
  const [blue, red, ally] = await Promise.all(players.map(player => player.view(match)))
  assert.deepEqual(blue, ally, 'Blue players received different views')
  assert.equal(blue.minute, red.minute, 'Clocks differ')
  return blue
}

async function run() {
  endpoint = socketURL()
  const host = new Player('FogBlue', 'blue')
  await host.connect({ type: 'create', name: host.name, side: host.side, solo: false, scenario })
  const { code } = host.seat
  const red = new Player('FogRed', 'red')
  const ally = new Player('FogAlly', 'blue')
  for (const player of [red, ally]) {
    await player.connect({ type: 'join', name: player.name, side: player.side, code })
  }
  await together(room => room.players.length === 3 && room.speed === 0 && room.state.minute === 0)

  // 两边都在暂停时发令，先确认己方路线，再让时钟推进。
  for (const player of [host, red]) {
    const side = player.side
    const other = side === 'blue' ? 'red' : 'blue'
    player.send({ type: 'order', unitId: side + '_cavalry', target: lines[side].retreat })
    player.send({ type: 'order', unitId: side + '_infantry', target: lines[other].destination })
  }
  await together(room => room.state.units.filter(unit => unit.path?.length).length === 2)
  host.send({ type: 'speed', speed: 7 })
  for (const minute of [7, 14, 21, 28, 35]) {
    await together(room => room.speed === 7 && room.state.minute === minute)
  }
  host.send({ type: 'speed', speed: 0 })
  const paused = await together(room => room.speed === 0)
  assert(paused.minute < expires, 'Contact expired before reconnect')
  await ally.close(false)
  await host.view(room => room.players.some(player => player.id === ally.seat.id && !player.online))
  await ally.resume()
  const restored = await together(room => room.players.length === 3 && room.players.every(player => player.online))
  assert.deepEqual(restored, paused, 'Reconnect changed the paused view')

  // 从第 35 分钟续推，逐次核对到第 87 分钟，必须实际检查过期边界。
  assert.equal(paused.minute, 35)
  host.send({ type: 'speed', speed: 4 })
  for (let minute = paused.minute + 4; minute <= expires; minute += 4) {
    await together(room => room.speed === 4 && room.state.minute === minute)
  }
}

try {
  await run()
} catch (error) {
  console.error('[FAIL] Fog fairness:', error.message)
  process.exitCode = 1
} finally {
  // 先释放客席，再由房主离开，最后一个席位退出时服务端删除房间。
  deadline = started + 43_000
  for (const player of players.toReversed()) {
    try {
      await player.leave()
    } catch (error) {
      player.ws?.close()
      console.error('[FAIL] Room cleanup:', error.message)
      process.exitCode = 1
    }
  }
}
if (!process.exitCode) console.log('[PASS] Both views, movement, shared memory, resume, 60-minute expiry and room cleanup')
