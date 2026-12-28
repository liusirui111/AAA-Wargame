import { setTimeout as sleep } from 'node:timers/promises'
import { check, enter, finishRoom, run, setStage } from './smoke.mjs'
import { same, score } from './victory.mjs'

const width = 12
const height = 8
const at = (x, y) => width * y + x
const startingCell = at(1, 2)
const captureCell = at(2, 2)
const blueId = 'rules-blue'
const redId = 'rules-red'
const vote = { type: 'surrender', action: 'vote' }

function unit(id, side, position, kind = 'cavalry') {
  return { id, side, kind, at: position, name: id, hp: 100, morale: 100, supply: 100, path: null, progress: 0, fighting: false }
}

function board({ majority = false, weighted = false, headquarters = false, combat = false } = {}) {
  const cells = Array.from({ length: width * height }, () => ({ terrain: 'plain' }))
  function town(x, y, owner, vp, hq) {
    cells[at(x, y)] = { terrain: 'town', road: true, objective: true, owner, vp, hq }
  }
  town(1, 2, 'blue', headquarters ? 2 : undefined, headquarters ? 'blue' : undefined)
  if (headquarters) {
    town(2, 2, 'red', 2, 'red')
    town(10, 6, 'red', 6)
    town(5, 6, '', 2)
  } else if (weighted) {
    town(2, 2, '', 2)
    town(1, 4, 'blue')
    town(1, 5, 'blue')
    town(10, 5, 'red', 2)
    town(10, 6, 'red', 4)
  } else {
    town(2, 2, '', undefined)
    town(1, 4, 'blue')
    town(10, 6, 'red')
    town(10, 5, majority ? 'blue' : 'red')
  }
  // 封住红军六个相邻格，避免溃退脱离后把全歼用例变成追击用例。
  const units = combat
    ? [
        ...[[8, 6], [10, 6], [8, 5], [9, 5], [8, 7], [9, 7]].map(([x, y], i) =>
          unit(`rules-ring-${i}`, 'blue', at(x, y), 'infantry')),
        unit(redId, 'red', at(9, 6), 'infantry'),
      ]
    : [unit(blueId, 'blue', startingCell), unit(redId, 'red', at(10, 6))]
  const victoryTarget = headquarters ? 9 : weighted ? 9 : undefined
  return { name: 'Settlement exercise', width, height, cells, units, victoryTarget }
}

function creation(scenario, settlement, solo = false) {
  return { type: 'create', name: 'Rules Host', side: 'blue', scenario, solo, settlement }
}

function effective(settlement, scenario) {
  return {
    scoreTarget: settlement?.scoreTarget ?? scenario.victoryTarget ?? 0,
    timeLimit: settlement?.timeLimit ?? 0,
    holdMinutes: settlement?.holdMinutes ?? (scenario.victoryTarget ? 0 : 120),
  }
}

function rules(frame, scenario, expected) {
  check(frame.rules === (scenario.victoryTarget ? 6 : 5), 'Settlement changed the scenario protocol version')
  same(effective(frame.state.settlement, scenario), expected, 'Unexpected effective settlement rules')
  check((frame.state.victoryTarget ?? 0) === (scenario.victoryTarget ?? 0), 'Settlement changed the original victory target')
}

async function open(scenario, settlement, solo = false) {
  const host = await enter('Rules host', creation(scenario, settlement, solo))
  const opening = await host.receive('state')
  rules(opening, scenario, effective(settlement, scenario))
  check(opening.state.minute === 0 && opening.speed === 0 && !opening.state.winner, 'Match is not paused at opening')
  return { host, opening }
}

async function opponent(host) {
  const enemy = await enter('Rules opponent', {
    type: 'join', name: 'Rules Opponent', side: 'red', code: host.seat.code,
  })
  return { enemy, theirs: await enemy.receive('state'), ours: await host.receive('state') }
}

function outcome(frame, winner, minute, reason) {
  check(frame.speed === 0 && frame.state.winner === winner && frame.state.minute === minute,
    'Match ended at the wrong minute, speed or winner')
  check(frame.state.events?.some(e => e.minute === minute && reason.test(e.text)), 'Expected terminal reason is missing')
}

async function finish(host, enemy) {
  if (enemy) await enemy.leave()
  await finishRoom(host)
}

async function waitUntil(host, minute) {
  return host.receive('state', r => r.state.minute >= minute || !!r.state.winner, 24_000)
}

async function endAt(host, minute, winner, reason) {
  const end = await waitUntil(host, minute)
  outcome(end, winner, minute, reason)
  return end
}

async function capture(host) {
  const planned = await host.command({ type: 'order', unitId: blueId, target: captureCell })
  check(planned.state.units.find(u => u.id === blueId)?.path?.at(-1) === captureCell, 'Capture route missing')
}

async function defaultsAndHold() {
  setStage('Legacy default hold and unchanged eastern defaults')
  const scenario = board({ majority: true })
  const { host, opening } = await open(scenario)
  check(opening.state.settlement == null || !Object.keys(opening.state.settlement).length, 'Legacy default should not require stored overrides')
  const { enemy } = await opponent(host)
  host.send({ type: 'speed', speed: 8 })
  const almost = await waitUntil(host, 112)
  check(almost.state.minute === 112 && almost.state.holdMinutes === 112 && !almost.state.winner, 'Legacy hold did not continue to 120 minutes')
  await endAt(host, 120, 'blue', /控制.*据点|过半/)
  await finish(host, enemy)

  const { easternFront } = await import('../web/src/east.ts')
  const east = await open(easternFront, undefined, true)
  rules(east.opening, easternFront, { scoreTarget: 70, timeLimit: 0, holdMinutes: 0 })
  const surrendered = await east.host.command(vote)
  outcome(surrendered, 'red', 0, /主动投降/)
  check(surrendered.state.surrendered === 'blue', 'Voluntary surrender did not survive the original eastern rules')
  await finish(east.host)

  const shorter = await open(scenario, { holdMinutes: 7, timeLimit: 7 })
  const joined = await opponent(shorter.host)
  shorter.host.send({ type: 'speed', speed: 8 })
  const held = await endAt(shorter.host, 7, 'blue', /控制.*据点|过半/)
  check(held.state.holdMinutes === 7, 'Custom hold threshold was not counted separately')
  await finish(shorter.host, joined.enemy)
  console.log('[PASS] Old 120-minute hold, Eastern 70-point default, surrender and custom hold priority')
}

async function timeLimits() {
  for (const weighted of [false, true]) {
    setStage(weighted ? 'Timed victory by weighted points' : 'Timed draw and paused clock')
    const scenario = board({ weighted })
    const options = { scoreTarget: 0, holdMinutes: 0, timeLimit: 21 }
    let { host } = await open(scenario, options)
    const { enemy, theirs, ours } = await opponent(host)
    same(theirs.state.settlement, ours.state.settlement, 'Opponent received different settlement rules')
    rules(theirs, scenario, effective(options, scenario))
    same(score(theirs.state.cells), weighted ? { total: 11, blue: 3, red: 6 } : { total: 5, blue: 2, red: 2 },
      'Unexpected opening points for time-limit fixture')
    host.send({ type: 'speed', speed: 8 })
    const first = await waitUntil(host, 8)
    check(first.state.minute === 8 && !first.state.winner, 'Match ended before its time limit')
    host.send({ type: 'speed', speed: 0 })
    const paused = await host.receive('state', r => r.speed === 0)
    await enemy.receive('state', r => r.speed === 0)
    const stoppedAt = paused.state.minute
    check(stoppedAt >= 8 && stoppedAt < options.timeLimit && !paused.state.winner, 'Fixture missed the pause window')
    await sleep(1_150)
    check(host.queue.length === 0 && enemy.queue.length === 0, 'Paused clock broadcast a tick')
    const seat = host.seat
    host.ws.close()
    await enemy.receive('state', r => r.players.some(p => p.id === seat.id && !p.online))
    host = await enter('Resumed rules host', { type: 'resume', code: seat.code, token: seat.token })
    const restored = await host.receive('state')
    check(host.seat.id === seat.id && restored.speed === 0 && restored.state.minute === stoppedAt, 'Resume changed seat or clock')
    same(restored.state.settlement, paused.state.settlement, 'Locked rules changed on reconnection')
    await enemy.receive('state', r => r.players.some(p => p.id === seat.id && p.online))
    host.send({ type: 'speed', speed: 8 })
    const winner = weighted ? 'red' : 'draw'
    const reason = /时间|时限|到时/
    const end = await endAt(host, options.timeLimit, winner, reason)
    const enemyEnd = await enemy.receive('state', r => !!r.state.winner)
    outcome(enemyEnd, winner, options.timeLimit, reason)
    same(enemyEnd.state.settlement, end.state.settlement, 'Terminal settlement rules differ across sides')
    await finish(host, enemy)
  }
  console.log('[PASS] Exact timeout, tied points, weighted leader, pause and reconnection')
}

async function priority() {
  setStage('Score reached before the time limit')
  const solo = await open(board(), { scoreTarget: 3, holdMinutes: 0, timeLimit: 24 }, true)
  await capture(solo.host)
  solo.host.send({ type: 'speed', speed: 8 })
  const scoreReason = /胜利点|分数线|得分达标/
  const early = await endAt(solo.host, 9, 'blue', scoreReason)
  check(score(early.state.cells).blue === 3, 'Score victory did not follow the objective capture')
  await finish(solo.host)

  setStage('Custom weighted score without changing the scenario target')
  const weighted = board({ weighted: true })
  weighted.cells[captureCell].vp = 4
  const weightedSolo = await open(weighted, { scoreTarget: 7, timeLimit: 24 }, true)
  await capture(weightedSolo.host)
  weightedSolo.host.send({ type: 'speed', speed: 8 })
  const weightedEnd = await endAt(weightedSolo.host, 9, 'blue', scoreReason)
  rules(weightedEnd, weighted, { scoreTarget: 7, timeLimit: 24, holdMinutes: 0 })
  check(score(weightedEnd.state.cells).blue === 7, 'Weighted capture did not use the custom threshold')
  await finish(weightedSolo.host)

  setStage('Score reached on the same minute as the time limit')
  const tied = await open(board(), { scoreTarget: 3, holdMinutes: 0, timeLimit: 9 })
  const scorePeer = await opponent(tied.host)
  await capture(tied.host)
  tied.host.send({ type: 'speed', speed: 8 })
  const won = await endAt(tied.host, 9, 'blue', scoreReason)
  check(!won.state.events.some(e => e.minute === 9 && /用尽|到时|期限届满|时间上限/.test(e.text)),
    'Timeout took precedence over reaching the score threshold')
  await finish(tied.host, scorePeer.enemy)

  setStage('Headquarters take precedence over timeout')
  const hq = await open(board({ headquarters: true }), { scoreTarget: 0, timeLimit: 9 })
  const hqPeer = await opponent(hq.host)
  await capture(hq.host)
  hq.host.send({ type: 'speed', speed: 8 })
  const conquered = await endAt(hq.host, 9, 'blue', /中枢|司令部/)
  same(score(conquered.state.cells), { total: 12, blue: 4, red: 6 }, 'Fixture did not distinguish points leader from headquarters winner')
  check(!conquered.state.surrendered && conquered.state.units.some(u => u.id === redId),
    'Forced surrender was recorded as voluntary surrender or elimination')
  await finish(hq.host, hqPeer.enemy)

  setStage('Elimination with optional scoring disabled')
  const battle = await open(board({ combat: true }), { scoreTarget: 0, holdMinutes: 0, timeLimit: 110 })
  const combatPeer = await opponent(battle.host)
  battle.host.send({ type: 'speed', speed: 8 })
  const destroyed = await battle.host.receive('state', r => !!r.state.winner, 18_000)
  check(destroyed.state.minute < 110 && !destroyed.state.units.some(u => u.side === 'red'), 'Expected enemy elimination before timeout')
  outcome(destroyed, 'blue', destroyed.state.minute, /全歼|覆灭/)
  await finish(battle.host, combatPeer.enemy)
  console.log('[PASS] Configured score, same-minute priority, headquarters and elimination')
}

async function disabledConditions() {
  setStage('Explicit zero disables the default weighted score condition')
  const weighted = board({ weighted: true })
  weighted.cells[captureCell].vp = 6
  const scoreDisabled = await open(weighted, { scoreTarget: 0, timeLimit: 17 })
  const scorePeer = await opponent(scoreDisabled.host)
  await capture(scoreDisabled.host)
  scoreDisabled.host.send({ type: 'speed', speed: 8 })
  const captured = await waitUntil(scoreDisabled.host, 16)
  check(captured.state.minute === 16 && score(captured.state.cells).blue === 9 && !captured.state.winner,
    'Disabled score condition still ended the match at the original threshold')
  await endAt(scoreDisabled.host, 17, 'blue', /时间|时限|到时/)
  await finish(scoreDisabled.host, scorePeer.enemy)

  setStage('Explicit zero disables the default continuous hold condition')
  const holdDisabled = await open(board({ majority: true }), { holdMinutes: 0, timeLimit: 129 })
  const holdPeer = await opponent(holdDisabled.host)
  holdDisabled.host.send({ type: 'speed', speed: 8 })
  const held = await waitUntil(holdDisabled.host, 128)
  check(held.state.minute === 128 && held.state.holdMinutes === 0 && !held.state.winner,
    'Disabled hold condition still ended the match at 120 minutes')
  await endAt(holdDisabled.host, 129, 'blue', /时间|时限|到时/)
  await finish(holdDisabled.host, holdPeer.enemy)
  console.log('[PASS] Explicit zero disabled original score and hold conditions while time limits remained active')
}

// 首包应被拒绝。若错误地建房或入房，先用该连接主动销毁测试席位。
async function rejectHello(endpoint, message, reason) {
  const ws = new WebSocket(endpoint)
  let admitted = false
  try {
    const result = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('Timed out waiting for first reply')), 8_000)
      ws.addEventListener('open', () => ws.send(JSON.stringify(message)), { once: true })
      ws.addEventListener('message', ({ data }) => {
        clearTimeout(timer)
        try {
          resolve(JSON.parse(data))
        } catch {
          reject(Error('Invalid hello response'))
        }
      }, { once: true })
      const fail = () => {
        clearTimeout(timer)
        reject(Error('Hello connection closed before a response'))
      }
      ws.addEventListener('close', fail, { once: true })
      ws.addEventListener('error', fail, { once: true })
    })
    admitted = result.type === 'welcome'
    check(result.type === 'error' && typeof result.message === 'string' && reason.test(result.message),
      'Invalid settlement request was not rejected with a relevant error')
  } finally {
    if (admitted && ws.readyState === WebSocket.OPEN) {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(Error('Unexpected seat did not close after leaving')), 8_000)
        ws.addEventListener('close', () => { clearTimeout(timer); resolve() }, { once: true })
        ws.send(JSON.stringify({ type: 'leave' }))
      }).finally(() => ws.close())
    } else ws.close()
  }
}

function endpoints() {
  const base = new URL(process.argv[2])
  if (!base.pathname.endsWith('/')) base.pathname += '/'
  const ws = new URL('ws', base)
  ws.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:'
  return { base, ws }
}

async function invalidInputs() {
  setStage('Invalid settlement bounds and types')
  const { ws } = endpoints()
  const scenario = board()
  const invalid = [
    { scoreTarget: 2 }, { scoreTarget: 6 }, { scoreTarget: 3.5 }, { scoreTarget: '3' },
    { timeLimit: -1 }, { timeLimit: 1.5 }, { holdMinutes: -1 }, { holdMinutes: 2.5 },
    { timeLimit: 1e30 }, { holdMinutes: null }, { unknownRule: 30 },
  ]
  for (const proposal of invalid) {
    await rejectHello(ws, creation(scenario, proposal), /settlement|score|target|time|hold|invalid request/i)
  }
  // 开局驻军会夺取所在地。总分仍为五分，但蓝方实际开局已有三分。
  const openingCapture = board()
  openingCapture.units[0].at = captureCell
  await rejectHello(ws, creation(openingCapture, { scoreTarget: 3 }), /settlement|score|target|opening|start/i)
  console.log('[PASS] Invalid settlement bounds, types and actual opening score were rejected')
}

async function previewAndLock() {
  setStage('Public preview before joining and immutable rules')
  const { base, ws } = endpoints()
  const scenario = board()
  const options = { scoreTarget: 4, timeLimit: 40, holdMinutes: 0 }
  // 支持带部署前缀的入口，可传入另一条包含房间码占位符的相对路由。
  const template = process.env.WARGAME_ROOM_PREVIEW ?? 'api/room-rules?code={code}'
  check(template.startsWith('api/') && template.includes('{code}'), 'Invalid relative room preview route')
  const previewLink = code => new URL(template.replace('{code}', encodeURIComponent(code)), base)
  const requestPreview = (url, headers) => fetch(url, {
    headers, signal: AbortSignal.timeout(8_000), redirect: 'error',
  })
  check((await requestPreview(previewLink('bad'))).status === 400, 'Malformed preview code was accepted')
  const privateRoom = await open(scenario, options, true)
  const privatePreview = await requestPreview(previewLink(privateRoom.host.seat.code))
  check(privatePreview.status === 404, 'Single-player room exposed a public preview')
  await finish(privateRoom.host)

  const { host, opening } = await open(scenario, options)
  const code = host.seat.code
  const previewURL = previewLink(code)
  const response = await requestPreview(previewURL)
  check(response.ok, `Room preview returned HTTP ${response.status}`)
  check(response.headers.get('cache-control')?.includes('no-store'), 'Room preview can be cached')
  const preview = await response.json()
  same(preview, { rules: 5, scenarioName: scenario.name, hasHeadquarters: false, settlement: effective(options, scenario) },
    'Room preview omitted required fields or returned private state')
  const disallowed = await requestPreview(previewURL, { Origin: 'https://example.invalid', 'Sec-Fetch-Site': 'cross-site' })
  check(disallowed.status === 403, 'Cross-site request was allowed to preview a room')
  check(host.queue.length === 0, 'Read-only room preview caused a room broadcast')
  host.send({ type: 'speed', speed: 0 })
  const previewed = await host.receive('state')
  same(previewed.players, opening.players, 'Public preview created or modified a seat')
  same(previewed.state, opening.state, 'Public preview changed battle state')

  await rejectHello(ws, {
    type: 'join', code, name: 'Rules Intruder', side: 'red', settlement: { scoreTarget: 3, timeLimit: 1 },
  }, /settlement|locked|immutable|invalid request/i)
  const { enemy, theirs, ours } = await opponent(host)
  check(ours.players.length === 2, 'Preview or rejected join left an extra seat')
  same(ours.state.settlement, opening.state.settlement, 'Join attempt changed host configuration')
  same(theirs.state.settlement, opening.state.settlement, 'Guest did not receive the same locked rules')
  host.send({ type: 'settlement', settlement: { timeLimit: 1 } })
  await host.expectError(/settlement|locked|immutable|invalid request/i)
  enemy.send({ type: 'settlement', settlement: { timeLimit: 1 } })
  await enemy.expectError(/settlement|locked|immutable|invalid request/i)
  host.send({ type: 'speed', speed: 0 })
  for (const client of [host, enemy]) {
    const updated = await client.receive('state')
    same(updated.state.settlement, opening.state.settlement, 'In-room mutation changed the locked rules')
  }
  await finish(host, enemy)
  const removed = await requestPreview(previewURL)
  check(removed.status === 404, 'A removed room still has a public preview')

  const weighted = board({ headquarters: true })
  const weightedOptions = { scoreTarget: 10, timeLimit: 40 }
  const weightedBattle = await open(weighted, weightedOptions)
  const weightedResponse = await requestPreview(previewLink(weightedBattle.host.seat.code))
  check(weightedResponse.ok, 'Weighted room preview was unavailable')
  same(await weightedResponse.json(), {
    rules: 6, scenarioName: weighted.name, victoryTarget: 9, hasHeadquarters: true,
    settlement: effective(weightedOptions, weighted),
  }, 'Weighted room preview lost the original target, custom target or headquarters')
  await finish(weightedBattle.host)
  console.log('[PASS] Public preview, shared rules and join/host/guest mutation rejection')
}

await run('settlement-rules.mjs', async () => {
  // 先校验非法建房，之后的长对局为创建限流桶留出自然补充时间。
  await invalidInputs()
  await defaultsAndHold()
  await timeLimits()
  await priority()
  await disabledConditions()
  await previewAndLock()
}, 'Settlement rules verified')
