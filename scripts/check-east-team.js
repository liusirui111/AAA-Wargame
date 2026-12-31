async (page) => {
  const browser = page.context().browser()
  const base = new URL('./', page.url())
  base.searchParams.set('theater', 'east')
  const clients = []
  const button = (p, name) => p.getByRole('button', { name, exact: true })
  const dialog = (p, name) => p.getByRole('dialog', { name, exact: true })
  const result = (p) => dialog(p, '战役结算')
  const banner = (p) => p.locator('.vp-banner[role="status"]')
  const shot = (p, name) => p.screenshot({
    path: 'output/playwright/v6-05-' + name + '.png',
    animations: 'disabled',
    maskColor: '#132321',
    mask: [p.locator('.join-code'), p.locator('.invite'), p.getByLabel('房间码', { exact: true })],
  })

  async function open(name, side, room) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const client = { context, states: [], voteActions: [], errors: 0, resumes: 0, seats: [] }
    clients.push(client)
    const p = client.p = await context.newPage()
    p.setDefaultTimeout(10000)
    p.on('pageerror', () => client.errors++)
    p.on('websocket', ws => {
      ws.on('framereceived', ({ payload }) => {
        // 只记录断言所需字段。欢迎回包、重连凭据和完整报文不进入日志。
        try {
          const { type, rules, state, surrenderVotes, id } = JSON.parse(String(payload))
          if (type === 'welcome') client.seats.push(id)
          if (type === 'state') client.states.push({
            rules, winner: state.winner, surrendered: state.surrendered,
            hasVotes: surrenderVotes !== undefined, votes: surrenderVotes?.length ?? 0,
          })
        } catch {}
      })
      ws.on('framesent', ({ payload }) => {
        try {
          const { type, action, requestId } = JSON.parse(String(payload))
          if (type === 'resume') client.resumes++
          if (type === 'surrender') client.voteActions.push({ action, requestId })
        } catch {}
      })
    })
    const url = new URL(base)
    if (room) url.searchParams.set('room', room)
    await p.goto(url.href)
    await p.getByText('服务已连接').waitFor({ state: 'attached' })
    if (!room) await button(p, '多人联机').click()
    await p.getByLabel('指挥官代号').fill(name)
    await button(p, side).click()
    await button(p, room ? '加入战局' : '创建房间').click()
    await p.locator('.battle .map-view canvas').waitFor({ timeout: 25000 })
    await p.locator('.battle').getByText(`多人联机 · ${side}`, { exact: true }).waitFor()
    if (client.states.at(-1)?.rules !== 6) throw Error('Eastern seat did not enter a weighted room')
    return client
  }

  async function askToSurrender(p) {
    await button(p, '离开战场').click()
    await button(dialog(p, '离开战场'), '主动投降').click()
    const confirm = dialog(p, '确认投降')
    await confirm.waitFor()
    return confirm
  }

  async function cleanup({ p, context }) {
    try {
      const replay = p?.getByRole('main', { name: '战役复盘' })
      if (await replay?.isVisible()) await button(replay, '返回战场').click()
      if (p && await result(p).isVisible()) {
        await button(result(p), '结束对局并返回大厅').click()
        await p.locator('.foyer').waitFor()
      } else if (p && await p.locator('.battle').isVisible()) {
        const currentDialog = p.locator('dialog[open]')
        if (await currentDialog.count()) await button(currentDialog, '关闭').click()
        await button(p, '离开战场').click()
        await button(dialog(p, '离开战场'), '退出并释放席位').click()
        await p.locator('.foyer').waitFor()
      }
    } finally {
      await context.close()
    }
  }

  let failure
  try {
    const host = await open('东线验收房主', '俄军')
    await button(host.p, '离开战场').click()
    const exit = dialog(host.p, '离开战场')
    await exit.getByText('请等待敌方指挥官加入', { exact: true }).waitFor()
    if (!await button(exit, '主动投降').isDisabled()) throw Error('Surrender enabled without an opponent')
    await button(exit, '关闭').click()
    const code = (await host.p.locator('.join-code span').innerText()).trim()
    if (!/^[A-Z0-9]{6}$/.test(code)) throw Error('Room code is invalid')
    const ally = await open('东线验收队友', '俄军', code)
    const enemy = await open('东线验收对手', '德奥联军', code)
    for (const { p } of clients) await p.locator('.join-code small', { hasText: '3/8' }).waitFor()
    let enemyUpdates = enemy.states.length

    const first = await askToSurrender(host.p)
    await first.getByText(/本方已有\s*0\s*\/\s*2\s*票/).waitFor()
    await button(first, '取消').click()
    await first.waitFor({ state: 'hidden' })
    if (host.voteActions.length) throw Error('Cancelling the confirmation submitted a vote')

    const renewed = await askToSurrender(host.p)
    await button(renewed, '确认投降').click()
    for (const p of [host.p, ally.p]) {
      await banner(p).getByText(/1\s*\/\s*2/).waitFor()
      if (await result(p).isVisible()) throw Error('One of two votes ended the match')
    }
    await button(banner(host.p), '撤回投票').click()
    await banner(host.p).waitFor({ state: 'hidden' })
    await banner(ally.p).waitFor({ state: 'hidden' })
    if (enemy.states.length !== enemyUpdates || enemy.states.some(s => s.hasVotes))
      throw Error('Opponent observed the initial vote or withdrawal')

    // 重连会产生公开席位更新，接续完成后单独统计下一轮匿名表决。
    const before = ally.states.length
    await ally.p.reload()
    await ally.p.locator('.battle .map-view canvas').waitFor({ timeout: 25000 })
    for (const { p } of clients) await p.locator('.join-code small', { hasText: '3/8' }).waitFor()
    if (ally.resumes !== 1 || !ally.seats[0] || ally.seats.length !== 2 || ally.seats[0] !== ally.seats[1] ||
      ally.states.length <= before || ally.states.at(-1).hasVotes || await banner(ally.p).isVisible())
      throw Error('Reconnect failed to retain the seat or restored a withdrawn ballot')
    enemyUpdates = enemy.states.length

    const again = await askToSurrender(host.p)
    await button(again, '确认投降').click()
    await banner(ally.p).getByText(/1\s*\/\s*2/).waitFor()
    const redDialog = await askToSurrender(enemy.p)
    await redDialog.getByText(/本方已有\s*0\s*\/\s*1\s*票/).waitFor()
    await shot(enemy.p, 'east-team-opponent-private')
    await button(redDialog, '取消').click()
    if (enemy.states.length !== enemyUpdates || enemy.states.some(s => s.hasVotes) || await banner(enemy.p).isVisible())
      throw Error('Opponent observed a private vote or its network update')

    await button(banner(ally.p), '参与表决').click()
    const decisive = dialog(ally.p, '确认投降')
    await decisive.getByText(/这是最后一票/).waitFor()
    await shot(ally.p, 'east-team-ally-vote')
    await button(decisive, '确认投降').click()
    for (const client of clients) {
      const { p } = client
      const summary = result(p)
      await summary.getByRole('heading', { name: '德奥联军获胜', exact: true }).waitFor()
      await summary.getByText(/俄军主动投降/).waitFor()
      await banner(p).waitFor({ state: 'hidden' })
      const final = client.states.at(-1)
      if (final?.winner !== 'red' || final.surrendered !== 'blue' || final.hasVotes)
        throw Error('Terminal state left stale votes or declared the wrong winner')
    }
    await shot(host.p, 'east-team-settlement')
    await button(result(host.p), '战役复盘').click()
    const replay = host.p.getByRole('main', { name: '战役复盘' })
    await replay.getByRole('heading', { name: '东线战争', exact: true }).waitFor()
    await replay.locator('.replay-map canvas').waitFor({ timeout: 25000 })
    await button(replay, '终局全图').click()
    await replay.locator('.replay-time').getByText(/俄军主动投降.*德奥联军获胜/).waitFor()
    await shot(host.p, 'east-team-defeat-replay')
    await button(replay, '返回战场').click()
    await result(host.p).waitFor()
    const commands = client => client.voteActions.map(v => v.action).join(',')
    if (commands(host) !== 'vote,withdraw,vote' || commands(ally) !== 'vote' || commands(enemy) !== '' ||
      clients.some(c => c.voteActions.some(v => !Number.isInteger(v.requestId) || v.requestId <= 0)))
      throw Error('Unexpected surrender actions or request IDs')
    if (clients.some(c => c.errors)) throw Error('Unexpected page error during eastern team battle')
    return 'Eastern three-seat voting, cancel, withdrawal, ally confirmation, privacy and settlement passed'
  } catch (error) {
    failure = error
    for (const [i, client] of clients.entries()) {
      if (client.p) await shot(client.p, 'east-team-failure-' + (i + 1))
    }
    throw error
  } finally {
    const cleanupErrors = []
    for (const client of clients.reverse()) {
      try {
        await cleanup(client)
      } catch (error) {
        cleanupErrors.push(error)
      }
    }
    if (cleanupErrors.length)
      throw new AggregateError(failure ? [failure, ...cleanupErrors] : cleanupErrors, 'Eastern test room cleanup failed')
  }
}
