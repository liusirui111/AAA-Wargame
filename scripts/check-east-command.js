async (page) => {
  const base = new URL(page.url())
  if (base.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(base.hostname) || !base.port)
    throw Error('Open a dedicated loopback test server before running this check')
  const mode = base.searchParams.get('check') ?? 'default'
  if (!['default', 'custom', 'disabled', 'settlement'].includes(mode))
    throw Error('Unknown eastern command check mode')
  base.search = '?theater=east'
  const browser = page.context().browser()
  const clients = []
  const button = (scope, name) => scope.getByRole('button', { name, exact: true })
  const dialog = (p, name) => p.getByRole('dialog', { name, exact: true })
  const strategy = (p) => dialog(p, '战略总图')
  const check = (ok, message) => {
    if (!ok) throw Error(message)
  }
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
  const equal = (a, b, message) => check(same(a, b), message)
  const view = (c) => c.views.at(-1)
  const army = (c) => view(c)?.armies.find((a) => a.id === 1)
  const one = '第1阶段 · 进攻 柯尼斯堡'
  const two = '第2阶段 · 进攻 但泽'
  const report = []

  async function until(test, message, timeout = 8000) {
    const deadline = Date.now() + timeout
    while (Date.now() < deadline) {
      if (test()) return
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    throw Error(message)
  }

  async function open(name, code, setup) {
    const context = await browser.newContext({ viewport: { width: 1540, height: 920 } })
    const c = { context, views: [], acks: [], errors: [], actions: [], hellos: [], closed: 0, leaves: 0 }
    clients.push(c)
    const p = c.p = await context.newPage()
    p.setDefaultTimeout(10000)
    p.on('pageerror', () => c.errors.push('page error'))
    p.on('websocket', (ws) => {
      ws.on('close', () => c.closed++)
      ws.on('framesent', ({ payload }) => {
        const { type, action, armyId, line, requestId } = JSON.parse(String(payload))
        if (type === 'army') c.actions.push({ action, armyId, line, requestId })
        else if (['create', 'join', 'resume'].includes(type)) c.hellos.push(type)
        else if (type === 'leave') c.leaves++
        else if (type === 'tactic' || type === 'order') c.actions.push({ action: type })
      })
      ws.on('framereceived', ({ payload }) => {
        const { type, requestId, speed, rules, state } = JSON.parse(String(payload))
        if (type === 'ack') c.acks.push(requestId)
        if (type === 'error') c.errors.push('server rejection')
        if (type !== 'state') return
        // 只留验收所需的公开据点和本方编制，不记录房间码、玩家身份或会话凭据。
        c.views.push({
          speed, rules, theater: state.theater, width: state.width, height: state.height,
          victoryTarget: state.victoryTarget, settlement: state.settlement, winner: state.winner, minute: state.minute,
          units: state.units.filter((u) => u.side === 'blue').map(({ id, at }) => ({ id, at })),
          armies: (state.armies ?? []).filter((a) => a.side === 'blue'),
          cities: state.cells.flatMap((cell, at) => cell.objective ? [{
            at, name: cell.name, owner: cell.owner, points: cell.vp, hq: cell.hq,
            terrain: cell.terrain, sea: cell.sea,
          }] : []),
        })
      })
    })
    const url = new URL(base)
    if (code) url.searchParams.set('room', code)
    await p.goto(url.href)
    await p.getByText('服务已连接').waitFor({ state: 'attached' })
    if (!code) await button(p, '多人联机').click()
    await p.getByLabel('指挥官代号').fill(name)
    await button(p, '俄军').click()
    if (setup) await setup(p)
    await button(p, code ? '加入战局' : '创建房间').click()
    await p.locator('.battle .map-view canvas').waitFor({ timeout: 25000 })
    check(view(c)?.rules === 6 && view(c).theater === 'east' && view(c).speed === 0,
      'Expected a paused, weighted eastern multiplayer room')
    return c
  }

  async function receipt(c, index, action, id, line) {
    await until(() => c.acks.length > index || c.errors.length, 'Timed out waiting for command acknowledgement')
    check(!c.errors.length, 'Command rejected or page error')
    const sent = c.actions[index]
    check(sent?.action === action && sent.armyId === id && same(sent.line, line), 'Unexpected UI command payload')
    check(Number.isInteger(sent.requestId) && sent.requestId > 0 && c.acks[index] === sent.requestId,
      'Server acknowledgement did not match the UI request')
    report.push(action + '#' + sent.requestId)
  }

  async function showPlan(p, queued) {
    await button(p, '选择第一集团军').click()
    await button(p, one).waitFor()
    if (queued) await button(p, two).waitFor()
    else await button(p, two).waitFor({ state: 'hidden' })
  }

  async function close(c) {
    try {
      const p = c.p
      const replay = p?.getByRole('main', { name: '战役复盘' })
      if (await replay?.isVisible()) await button(replay, '返回战场').click()
      if (!p || !(await p.locator('.battle').isVisible())) return
      if (await strategy(p).isVisible()) await p.keyboard.press('Escape')
      const result = dialog(p, '战役结算')
      if (await result.isVisible()) {
        await button(result, '结束对局并返回大厅').click()
      } else {
        if (!(await dialog(p, '离开战场').isVisible())) await button(p, '离开战场').click()
        await button(dialog(p, '离开战场'), '退出并释放席位').click()
      }
      await p.locator('.foyer').waitFor()
      await until(() => c.leaves === 1, 'UI did not send the leave request')
    } finally {
      await c.context.close()
    }
  }

  function configure(scoreTarget, timeLimit = 0) {
    return async (p) => {
      await p.getByText('结算规则', { exact: true }).click()
      const rules = p.getByRole('group', { name: '开局结算规则' })
      await rules.getByLabel('获胜分数线', { exact: true }).selectOption(scoreTarget ? 'custom' : 'off')
      if (scoreTarget) await rules.getByLabel('获胜分数线数值（分）', { exact: true }).fill(String(scoreTarget))
      if (timeLimit) {
        await rules.getByLabel('整局时限', { exact: true }).selectOption('custom')
        await rules.getByLabel('整局时限数值（分钟）', { exact: true }).fill(String(timeLimit))
      }
    }
  }

  async function verifySettlement() {
    const disabled = await open('关闭阈值验收', null, configure(0, 3))
    const p = disabled.p
    check(view(disabled).victoryTarget === 70 && view(disabled).settlement?.scoreTarget === 0 &&
      view(disabled).settlement?.timeLimit === 3, 'Disabled threshold and time limit missing from authoritative view')
    await p.keyboard.press('m')
    const map = strategy(p)
    const index = map.getByRole('combobox', { name: '城市索引' })
    await map.getByText('分数线已关闭', { exact: true }).waitFor()
    await map.getByText('距时限 3 / 3 战场分钟', { exact: true }).waitFor()
    await index.selectOption({ label: '柯尼斯堡 ★ · 5 分' })
    const estimate = map.locator('.strategy-estimate')
    check(/俄军\s*55\s*德奥联军\s*45/.test(await estimate.innerText()), 'Disabled threshold changed the city weighting')
    check(!/距目标|满足分数线|70 分获胜/.test(await map.innerText()), 'Disabled threshold is still presented')
    await index.selectOption({ label: '华沙 ★ · 5 分' })
    await estimate.getByText(/若到时维持此比分，同分平局/).waitFor()
    check(!view(disabled).winner && disabled.actions.length === 0, 'Deadline forecast ended the battle or issued an order')
    await p.keyboard.press('Escape')
    await button(p, '8倍速').click()
    await until(() => view(disabled)?.winner === 'draw' && view(disabled).minute === 3 && view(disabled).speed === 0,
      'Server did not settle an equal score at the configured deadline')
    const result = dialog(p, '战役结算')
    await button(result, '战役复盘').click()
    const replay = p.getByRole('main', { name: '战役复盘' })
    await replay.getByText('分数线已关闭', { exact: true }).waitFor()
    await button(replay, '终局全图').click()
    await replay.getByText(/已到 3 战场分钟时限/).waitFor()
    await replay.locator('.replay-time').getByText('平局', { exact: true }).waitFor()
    await button(replay, '返回战场').click()
    check(clients.every((c) => !c.errors.length), 'Unexpected page error or server rejection')
    return 'PASS: disabled score target; weighted preview; 3-minute equal-score draw and replay'
  }

  let failure
  try {
    if (mode === 'settlement') return await verifySettlement()
    const target = mode === 'custom' ? 55 : mode === 'disabled' ? 0 : 70
    const host = await open('北线指挥', null, mode === 'default' ? undefined : configure(target))
    const p = host.p
    const code = (await p.locator('.join-code span').innerText()).trim()
    check(/^[A-Z0-9]{6}$/.test(code), 'Invalid room code in the UI')
    const ally = await open('北线联络', code)
    for (const c of clients) {
      await c.p.locator('.join-code small', { hasText: '2/8' }).waitFor()
      equal(view(c).victoryTarget, 70, 'Room options changed the source scenario')
      equal(view(c).settlement?.scoreTarget ?? view(c).victoryTarget, target, 'Incorrect effective score target')
    }

    const organize = button(p, '按战区编组')
    check(/北线.*中线.*南线/.test(await organize.getAttribute('title')), 'Wrong eastern organization labels')
    await organize.click()
    await button(p, '确认编组').click()
    await receipt(host, 0, 'organize', 0, undefined)
    const s = view(host)
    const sectors = [[], [], []]
    for (const u of s.units) sectors[Math.floor(Math.floor(u.at / s.width) * 3 / s.height)].push(u.id)
    check(s.width === 96 && s.height === 64 && sectors.every((sector) => sector.length > 0), 'Invalid eastern setup')
    await until(() => view(ally)?.armies.length === 3, 'Ally did not receive eastern armies')
    for (const c of clients) {
      equal(view(c).armies.map((a) => a.id), [1, 2, 3], 'Expected three eastern armies')
      for (const a of view(c).armies)
        equal([...a.members].sort(), [...sectors[a.id - 1]].sort(), 'Army membership did not match row-based sectors')
    }

    const map = strategy(p)
    await p.keyboard.press('m')
    await map.waitFor()
    await map.getByText(target ? target + ' 分获胜' : '分数线已关闭', { exact: true }).waitFor()
    const pins = map.locator('.strategy-pin')
    const index = map.getByRole('combobox', { name: '城市索引' })
    const detail = map.locator('.strategy-estimate')
    check(await pins.count() === 30 && s.cities.length === 30, 'Expected thirty eastern cities')
    const score = (side) => s.cities.filter((c) => c.owner === side).reduce((n, c) => n + c.points, 0)
    equal([score('blue'), score('red')], [50, 50], 'Incorrect opening score')
    for (const c of s.cities) {
      const pin = map.locator('.strategy-pin[data-at="' + c.at + '"]')
      await pin.click()
      equal(await index.inputValue(), String(c.at), 'A city selected the wrong grid cell')
      const ours = score('blue') + (c.owner === 'blue' ? 0 : c.points)
      const theirs = score('red') - (c.owner === 'red' ? c.points : 0)
      check(new RegExp('俄军\\s*' + ours + '\\s*德奥联军\\s*' + theirs).test(await detail.innerText()),
        'Wrong score prediction for ' + c.name)
    }
    check(host.actions.length === 1, 'City selection submitted a command')

    const targets = ['柯尼斯堡', '但泽'].map((name) => s.cities.find((c) => c.name === name))
    check(targets.every((c) => c?.owner === 'red' && c.points >= 4 && c.terrain === 'town' && !c.sea),
      'Expected passable high-value enemy towns')
    const [first, next] = targets.map((c) => c.at)
    const selectArmy = map.getByRole('combobox', { name: '指挥集团军' })
    await selectArmy.selectOption('1')
    await index.selectOption(String(first))
    check((await detail.innerText()).includes('分差改善 +10'), 'Incorrect headquarters score swing')
    if (target === 55) await detail.getByText('满足分数线条件', { exact: true }).waitFor()
    else if (!target) check(!/距目标|满足分数线/.test(await detail.innerText()), 'Disabled score target still affects preview')
    else await detail.getByText('距目标还差 15 分', { exact: true }).waitFor()
    check(!view(host).winner && host.actions.length === 1, 'Preview ended the battle or issued an order')
    await button(map, '进攻此城').click()
    await receipt(host, 1, 'attack', 1, [first])
    await until(() => clients.every((c) => army(c)?.mode === 'attack' && same(army(c).offensive, [first])),
      'Immediate objective not synchronized')
    await map.waitFor({ state: 'hidden' })
    await button(p, one).waitFor()

    await p.keyboard.press('m')
    equal(await selectArmy.inputValue(), '1', 'Previously selected army was not retained')
    await index.selectOption(String(next))
    await button(map, '排在后面').click()
    check((await map.locator('.strategy-orders p').innerText()).includes('保留原计划'), 'Missing append order explanation')
    await button(map, '进攻此城').click()
    await receipt(host, 2, 'queue-attack', 1, [next])
    const queued = (c) => same(army(c)?.offensive, [first]) &&
      same(army(c)?.queue, [{ mode: 'attack', line: [next] }])
    await until(() => clients.every(queued), 'Queued objective did not synchronize')
    await button(p, two).waitFor()
    await showPlan(ally.p, true)

    await p.keyboard.press('m')
    await index.selectOption(String(next))
    check((await map.locator('.strategy-orders p').innerText()).includes('2/4'), 'Reopened chart lost the stage count')
    await p.mouse.move(1, 1)
    if (mode === 'custom') {
      // 只截图战略总图弹窗，排除战场界面的房间码和席位信息。
      await map.screenshot({
        path: 'output/playwright/v6-east-orders-settlement.png',
        animations: 'disabled',
      })
    }
    await p.keyboard.press('Escape')
    await map.waitFor({ state: 'hidden' })

    const before = host.views.length
    await p.reload()
    await p.locator('.battle .map-view canvas').waitFor({ timeout: 25000 })
    await until(() => host.closed >= 1 && host.hellos.at(-1) === 'resume' &&
      host.views.length > before && queued(host), 'Reconnected server snapshot lost the two-stage plan')
    equal(view(host).settlement?.scoreTarget ?? view(host).victoryTarget, target, 'Reconnection changed the score target')
    await showPlan(p, true)
    await button(p, '撤回末段').click()
    await receipt(host, 3, 'undo-stage', 1, undefined)
    await until(() => clients.every((c) => same(army(c)?.offensive, [first]) && !army(c)?.queue?.length),
      'Undo did not remove just the last stage on both clients')
    for (const c of clients) {
      await button(c.p, one).waitFor()
      await button(c.p, two).waitFor({ state: 'hidden' })
    }
    equal([host.actions.length, ally.actions.length, host.errors.length, ally.errors.length], [4, 0, 0, 0],
      'Unexpected command or application error')
    return 'PASS: 3 sectors; 30 previews; 2-stage plan; reopen, resume, ally sync and undo; score target ' +
      (target || 'off') + '; acks ' + report.join(', ')
  } catch (error) {
    failure = error
    throw error
  } finally {
    const cleanupErrors = []
    for (const c of clients.reverse()) {
      try { await close(c) } catch (error) { cleanupErrors.push(error) }
    }
    if (cleanupErrors.length)
      throw new AggregateError(failure ? [failure, ...cleanupErrors] : cleanupErrors, 'Eastern test room cleanup failed')
  }
}
