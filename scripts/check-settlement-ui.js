async (page) => {
  const base = new URL('./', page.url())
  const selectedCase = new URL(page.url()).searchParams.get('case')
  const check = (ok, why) => { if (!ok) throw Error(why) }
  check(base.hostname === '127.0.0.1' && base.port === '19377', 'Use the isolated settlement test service')
  const evidence = 'output/playwright/settlement-ui/'
  const browser = page.context().browser()
  const results = []
  const secrets = new Set()
  const button = (p, name, scope = p) => scope.getByRole('button', { name, exact: true })
  const battle = (p) => p.locator('.battle')
  const lobby = (p) => p.locator('.foyer')
  const dialog = (p, name) => p.getByRole('dialog', { name, exact: true })
  const replay = (p) => p.getByRole('main', { name: '战役复盘', exact: true })
  const result = (p) => dialog(p, '战役结算')
  const view = (client) => client.states.at(-1)
  const clean = (text) => {
    for (const secret of secrets) text = text.split(secret).join('[redacted]')
    return text.replace(/([?&](?:room|code)=)[A-Z0-9]{6}/gi, '$1[redacted]')
  }
  const shot = (p, name) => p.screenshot({
    path: evidence + name + '.png',
    animations: 'disabled',
    maskColor: '#132321',
    mask: [p.locator('.join-code,.invite,.room-code,[data-room-code]'), p.getByLabel('房间码', { exact: true })],
  })

  async function waitFor(read, label, timeout = 10_000) {
    const end = Date.now() + timeout
    while (Date.now() < end) {
      const got = read()
      if (got) return got
      await new Promise(resolve => setTimeout(resolve, 60))
    }
    throw Error(label)
  }

  function derive(frame) {
    const s = frame.state
    const weighted = (s.victoryTarget ?? 0) > 0
    const score = { blue: 0, red: 0 }
    for (const c of s.cells) {
      if (c.objective && c.owner) score[c.owner] += weighted ? c.vp || 1 : 1
    }
    const bridge = s.cells.findIndex(c => c.name === '拉费泰桥' && c.objective)
    const custom = s.settlement ?? {}
    return {
      scenario: s.name, version: frame.rules, minute: s.minute, speed: frame.speed, solo: frame.solo,
      winner: s.winner, score, seats: frame.players.length, bridge, owner: s.cells[bridge]?.owner,
      held: s.holdMinutes, leading: s.holdSide,
      rule: {
        scoreTarget: custom.scoreTarget ?? s.victoryTarget ?? 0,
        timeLimit: custom.timeLimit ?? 0,
        holdMinutes: custom.holdMinutes ?? (weighted ? 0 : 120),
      },
      reason: s.winner ? s.events?.at(-1)?.text : undefined,
    }
  }

  async function open(clients, scenario = 'east') {
    const ctx = await browser.newContext({ viewport: { width: 1480, height: 1020 } })
    const c = { ctx, states: [], outgoing: [], errors: [], connected: false }
    clients.push(c)
    const p = c.p = await ctx.newPage()
    p.setDefaultTimeout(8000)
    p.on('pageerror', (error) => c.errors.push(clean(error.message)))
    p.on('websocket', (ws) => {
      ws.on('framereceived', ({ payload }) => {
        const frame = JSON.parse(String(payload))
        if (frame.type === 'welcome') secrets.add(frame.code)
        if (frame.type === 'state') {
          c.connected = true
          c.states.push(derive(frame))
        }
      })
      ws.on('framesent', ({ payload }) => {
        const { type, target, speed, settlement } = JSON.parse(String(payload))
        // 只保留测试需要的公开字段，房间码、口令和席位凭据不写入日志。
        c.outgoing.push({ type, target, speed, settlement })
      })
    })
    const url = new URL(base)
    if (scenario === 'east') url.searchParams.set('theater', 'east')
    await p.goto(url.href)
    await p.getByText('服务已连接', { exact: true }).waitFor({ state: 'attached' })
    return c
  }

  async function configure(p, rules, options = {}) {
    if (options.classic) {
      await button(p, '选择战役').click()
      await dialog(p, '选择战役').getByRole('button', { name: /马恩河战役/ }).click()
      await lobby(p).getByRole('heading', { name: '马恩河战役', exact: true }).waitFor()
    }
    if (options.multiplayer) await button(p, '多人联机').click()
    const panel = p.locator('.settlement-setup')
    await panel.locator('summary').click()
    if (!options.classic) check(await panel.getByLabel('过半连续守时', { exact: true }).count() === 0, 'East offered classic majority holding')
    for (const [label, value, unit] of [
      ['获胜分数线', rules.scoreTarget, '分'],
      ['整局时限', rules.timeLimit, '分钟'],
      ['过半连续守时', rules.holdMinutes, '分钟'],
    ]) {
      if (value === undefined) continue
      await panel.getByLabel(label, { exact: true }).selectOption(value === 0 ? 'off' : 'custom')
      if (value > 0) await panel.getByRole('textbox', { name: label + '数值（' + unit + '）', exact: true }).fill(String(value))
    }
    if (options.capture) await shot(p, options.capture)
    await button(p, options.multiplayer ? '创建房间' : '开始推演').click()
    await battle(p).locator('.map-view canvas').waitFor({ timeout: 24_000 })
  }

  function ruleIs(state, expected) {
    return Object.entries(expected).every(([key, value]) => state?.rule[key] === value)
  }

  function expectRules(client, rules, version) {
    const frame = view(client)
    check(frame?.version === version && ruleIs(frame, rules), 'Active room rules differ from the selected values')
  }

  async function paused(c) {
    const previous = view(c)
    const clock = await battle(c.p).locator('.clock').innerText()
    await c.p.waitForTimeout(1350)
    const now = view(c)
    check(now?.minute === previous.minute && now.speed === 0 && await battle(c.p).locator('.clock').innerText() === clock, 'Clock advanced while paused')
  }

  async function advance(c, speed = 8) {
    await button(c.p, speed + '倍速', battle(c.p)).click()
  }

  async function checkReplay(c, last, { reason = /整局时限|战场时限|时限|到时/ } = {}) {
    const { p } = c
    const end = result(p)
    await end.waitFor()
    const winners = { blue: last.version === 6 ? '俄军获胜' : '协约国获胜', red: '德奥联军获胜', draw: '平局' }
    await end.getByRole('heading', { name: winners[last.winner], exact: true }).waitFor()
    check(reason.test(last.reason) && (await end.innerText()).includes(last.reason), 'The settlement did not show its authoritative reason')
    check(await button(p, '8倍速', battle(p)).isDisabled(), 'Terminal speed controls are enabled')
    await paused(c)
    const clock = (await battle(p).locator('.clock').allInnerTexts())[0].replace(/\s+/g, ' ').trim()
    await button(p, '战役复盘', end).click()
    const archive = replay(p)
    await archive.locator('.replay-map canvas').waitFor({ timeout: 24_000 })
    await button(p, '终局全图', archive).click()
    check((await archive.locator('.replay-time time').innerText()).trim() === clock, 'Replay terminal time differs from the battlefield clock')
    await archive.getByText(last.reason, { exact: true }).first().waitFor()
    const rules = await archive.locator('.replay-forces').innerText()
    check(new RegExp('(?:/\\s*|已到\\s*)' + last.rule.timeLimit + '\\s*战场分钟').test(rules),
      'Replay did not preserve the chosen time limit')
    if (last.version === 6) {
      for (const side of ['blue', 'red']) {
        const points = await archive.locator('.replay-force.' + side + ' dl dd').first().innerText()
        const value = points.replace(/\s/g, '')
        check(value === String(last.score[side]) + (last.rule.scoreTarget ? '/' + last.rule.scoreTarget : ''),
          'Replay lost the winning score, selected target or disabled score setting')
      }
      if (!last.rule.scoreTarget) {
        await archive.getByText(/分数线.*关闭|关闭.*分数线/).first().waitFor()
      }
    } else {
      check(!/\/\s*120\s*分钟|(?:过半|多数)[^\n]*120\s*分钟/.test(rules), 'Classic replay restored the default 120-minute hold')
      check(last.rule.holdMinutes
        ? new RegExp('(?:过半|多数)[^\\n]*' + last.rule.holdMinutes + '\\s*分钟').test(rules)
        : /过半[^\n]*关闭/.test(rules),
      'Classic replay did not display the custom hold value or its disabled state')
    }
    await button(p, '返回战场', archive).click()
    return clock
  }

  async function close(c) {
    const p = c.p
    try {
      if (!p) return
      if (await replay(p).isVisible()) await button(p, '返回战场', replay(p)).click()
      if (await result(p).isVisible()) {
        await button(p, '结束对局并返回大厅', result(p)).click()
      } else if (await battle(p).isVisible()) {
        const modal = p.locator('dialog[open]')
        if (await modal.count()) await button(p, '关闭', modal).click()
        await button(p, '离开战场', battle(p)).click()
        await button(p, '退出并释放席位', dialog(p, '离开战场')).click()
      } else if (c.connected) {
        // 如果刷新后尚未恢复席位，先从本次测试创建的会话恢复再主动退出。
        const ticket = button(p, '继续上局', lobby(p))
        if (await ticket.isVisible()) {
          await ticket.click()
          await battle(p).waitFor()
          await closeBattle(p)
        }
      }
      if (c.connected) {
        await lobby(p).waitFor()
        check(c.outgoing.some(req => req.type === 'leave'), 'No leave command was sent')
      }
    } finally {
      await c.ctx.close()
    }
  }

  async function closeBattle(p) {
    if (await result(p).isVisible()) {
      await button(p, '结束对局并返回大厅', result(p)).click()
    } else {
      await button(p, '离开战场', battle(p)).click()
      await button(p, '退出并释放席位', dialog(p, '离开战场')).click()
    }
  }

  async function reloadSeat(c, expected) {
    const p = c.p
    const before = c.states.length
    const beforeRequests = c.outgoing.length
    const minute = view(c).minute
    await p.reload()
    await battle(p).locator('.map-view canvas').waitFor({ timeout: 24_000 })
    await waitFor(() => c.states.length > before && view(c), 'Refresh did not restore the seat')
    check(c.outgoing.slice(beforeRequests).some(req => req.type === 'resume'), 'Reload did not resume the reserved seat')
    expectRules(c, expected, 6)
    check(view(c).minute === minute && view(c).speed === 0, 'Refresh changed the paused game clock')
  }

  async function run(name, scenario) {
    if (selectedCase && selectedCase !== name) return
    const clients = []
    let outcome
    let stage = 'opening'
    try {
      outcome = { scenario: name, data: await scenario(clients, (next) => { stage = next }) }
      check(clients.every(c => !c.errors.length), 'Browser page error: ' + clients.flatMap(c => c.errors).join(', '))
      outcome.status = 'passed'
    } catch (error) {
      outcome = { scenario: name, status: 'failed', stage, error: clean(error.message) }
    } finally {
      const cleanup = []
      for (const c of clients.reverse()) {
        try { await close(c) } catch (error) { cleanup.push(clean(error.message)) }
      }
      if (cleanup.length) outcome = { ...outcome, status: 'failed', cleanup }
      results.push(outcome)
    }
  }

  await run('solo-east', async (clients, stage) => {
    const c = await open(clients)
    const rules = { scoreTarget: 77, timeLimit: 3, holdMinutes: 0 }
    await configure(c.p, { scoreTarget: 77, timeLimit: 3 }, { capture: 'solo-settings' })
    expectRules(c, rules, 6)
    check(view(c).solo && view(c).minute === 0, 'Single-player did not open paused')
    stage('time-limit-draw')
    await advance(c)
    const final = await waitFor(() => view(c)?.winner && view(c), 'Short solo round did not end')
    check(final.winner === 'draw' && final.minute === 3 && final.score.blue === 50 && final.score.red === 50, 'Solo round did not draw at minute three with 50–50')
    stage('terminal-replay')
    const clock = await checkReplay(c, final)
    return { final, clock }
  })

  await run('solo-east-disabled-score', async (clients, stage) => {
    const c = await open(clients)
    const rules = { scoreTarget: 0, timeLimit: 2, holdMinutes: 0 }
    await configure(c.p, { scoreTarget: 0, timeLimit: 2 })
    expectRules(c, rules, 6)
    await battle(c.p).getByText('分数线关闭', { exact: true }).waitFor()
    stage('disabled-score-replay')
    await advance(c)
    const final = await waitFor(() => view(c)?.winner && view(c), 'Disabled-score round did not end')
    check(final.winner === 'draw' && final.minute === 2 && ruleIs(final, rules), 'Disabled-score round did not draw at its own time limit')
    const clock = await checkReplay(c, final)
    return { final, clock }
  })

  await run('team-east', async (clients, stage) => {
    const host = await open(clients)
    const rules = { scoreTarget: 80, timeLimit: 20, holdMinutes: 0 }
    await configure(host.p, { scoreTarget: 80, timeLimit: 20 }, { multiplayer: true })
    expectRules(host, rules, 6)
    const guest = await open(clients)
    const code = (await host.p.locator('.join-code span').innerText()).trim()
    check(/^[A-Z0-9]{6}$/.test(code), 'Host did not obtain a room code')
    secrets.add(code)
    stage('pre-join-rule-preview')
    await button(guest.p, '使用房间码加入').click()
    const previewReply = guest.p.waitForResponse(r => new URL(r.url()).pathname.endsWith('/api/room-rules'))
    await guest.p.getByLabel('房间码', { exact: true }).fill(code)
    const response = await previewReply
    check(response.ok(), 'Public room rule preview was rejected')
    const data = await response.json()
    check(Object.keys(data).every(key => ['scenarioName', 'rules', 'victoryTarget', 'hasHeadquarters', 'settlement'].includes(key)) &&
      Object.keys(data.settlement).length === 3 && ruleIs({ rule: data.settlement }, rules), 'Public preview has private fields or the wrong values')
    const preview = guest.p.getByRole('region', { name: '房间结算规则' })
    await preview.getByText('80 分', { exact: true }).waitFor()
    await preview.getByText('20 分钟', { exact: true }).waitFor()
    await preview.getByText('规则已锁定', { exact: true }).waitFor()
    check(guest.outgoing.length === 0 && await preview.locator('input,select').count() === 0, 'Preview joined early or exposed editable rules')
    await shot(guest.p, 'team-prejoin')
    stage('join-and-lock')
    await button(guest.p, '加入战局').click()
    await battle(guest.p).locator('.map-view canvas').waitFor({ timeout: 24_000 })
    expectRules(guest, rules, 6)
    const join = guest.outgoing.find(req => req.type === 'join')
    check(join && join.settlement === undefined && await lobby(guest.p).locator('.settlement-setup').count() === 0 &&
      await button(guest.p, '8倍速', battle(guest.p)).isDisabled(), 'Guest could supply rules or control the clock')
    stage('paused-and-refresh')
    await advance(host, 2)
    await waitFor(() => view(host)?.minute >= 2, 'The team clock never advanced')
    await button(host.p, '暂停', battle(host.p)).click()
    await waitFor(() => view(host).speed === 0, 'Host failed to pause')
    await paused(host)
    await reloadSeat(guest, rules)
    await paused(guest)
    await battle(host.p).getByText(/^目标\s*80$/).waitFor()
    await battle(guest.p).getByText(/^目标\s*80$/).waitFor()
    await shot(host.p, 'team-battlefield')
    stage('settlement-and-replay')
    await advance(host)
    const final = await waitFor(() => view(host)?.winner && view(host), 'The multiplayer clock did not reach its limit')
    await waitFor(() => view(guest)?.winner && view(guest), 'Guest missed the terminal snapshot')
    check(final.winner === 'draw' && final.minute === 20 && view(guest).minute === final.minute && ruleIs(view(guest), rules),
      'The two seats did not agree on the timed result and locked rules')
    const clock = await checkReplay(host, final)
    check(await checkReplay(guest, view(guest)) === clock, 'The restored guest replay disagrees with the host')
    return { final, clock, refreshed: true }
  })

  async function classic(clients, stage, holdMinutes) {
    const c = await open(clients, 'west')
    const rules = { scoreTarget: 0, timeLimit: 72, holdMinutes }
    await configure(c.p, { timeLimit: rules.timeLimit, holdMinutes }, { multiplayer: true, classic: true })
    expectRules(c, rules, 5)
    const p = c.p
    stage('capture-bridge')
    await battle(p).locator('.unit-row', { hasText: '英军骑兵旅' }).click()
    await button(p, '据点', battle(p)).click()
    await button(p, '定位拉费泰桥', battle(p)).click()
    const canvas = battle(p).locator('.map-view canvas')
    const box = await canvas.boundingBox()
    check(box, 'The legacy battlefield canvas is missing')
    await canvas.click({ button: 'right', position: { x: box.width / 2, y: box.height / 2 } })
    await waitFor(() => c.outgoing.some(req => req.type === 'order' && req.target === view(c).bridge), 'The cavalry did not receive the bridge order')
    await advance(c)
    await waitFor(() => view(c)?.owner === 'blue', 'The cavalry did not capture the central bridge')
    stage('legacy-hold-result')
    const final = await waitFor(() => view(c)?.winner && view(c), 'The classic round did not settle')
    if (holdMinutes) {
      check(final.winner === 'blue' && final.minute < rules.timeLimit && final.held === holdMinutes && /过半据点/.test(final.reason),
        'The classic round did not settle at the custom hold duration')
    } else {
      check(final.winner === 'blue' && final.minute === rules.timeLimit && final.held === 0 &&
        c.states.every(f => !f.leading && f.held === 0) && /时限/.test(final.reason),
      'The classic majority timer still ran with its rule disabled')
    }
    await checkReplay(c, final, { reason: holdMinutes ? /过半据点/ : /时限/ })
    return { final }
  }

  await run('classic-custom-hold', (clients, stage) => classic(clients, stage, 9))
  await run('classic-disabled-hold', (clients, stage) => classic(clients, stage, 0))
  check(results.length > 0, 'Unknown settlement test case')
  return results
}
