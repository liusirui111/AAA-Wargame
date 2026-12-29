async (page) => {
  const ctx = await page.context().browser().newContext({ viewport: { width: 1580, height: 960 } })
  const p = await ctx.newPage()
  p.setDefaultTimeout(6800)
  const btn = (name) => p.getByRole('button', { name, exact: true })
  const click = (name) => btn(name).click()
  const map = p.locator('.map-view canvas')
  const stages = p.locator('.order-stage')
  const events = []
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  // 只记录测试席位接收的公开据点、己方线段和分钟，不能用模拟指令替代界面操作。
  let lastPlan = ''
  let owner = ''
  p.on('websocket', (socket) => {
    socket.on('framereceived', ({ payload }) => {
      const { state } = JSON.parse(payload.toString())
      if (!state || state.width !== 17 || state.height !== 11) return
      const g = state.armies?.find((a) => a.id === 1 && a.side === 'blue')
      if (g && g.mode !== 'idle') {
        const plan = [g.mode === 'defend' ? g.front : g.offensive, ...(g.queue ?? []).map((o) => o.line)]
        if (lastPlan !== JSON.stringify(plan)) {
          lastPlan = JSON.stringify(plan)
          events.push([state.minute, g.mode, plan])
        }
      }
      const west = state.cells[122].owner || ''
      if (west !== owner) {
        events.push([state.minute, 'bridge', west])
        owner = west
      }
    })
  })
  const draw = async (key, count, start, end = start) => {
    await p.keyboard.press(key)
    await p.locator('.draw-banner').waitFor()
    // 复位后的格心以地图中心为原点，使用从一开始的列、行坐标。
    const b = await map.boundingBox()
    const step = Math.min((b.width - 24) / 17.5, (b.height - 40) / (5 * Math.sqrt(3) + 2 / Math.sqrt(3)))
    const center = ([x, y]) => [
      b.x + b.width / 2 + (x - 0.5 + ((y - 1) & 1) / 2 - 8.75) * step,
      b.y + b.height / 2 + (y - 6) * (Math.sqrt(3) / 2) * step,
    ]
    await p.mouse.move(...center(start))
    await p.mouse.down()
    if (start !== end) await p.mouse.move(...center(end), { steps: 8 })
    await p.mouse.up()
    await stages.nth(count - 1).waitFor()
  }
  try {
    await p.goto(new URL('./', page.url()).href)
    await p.getByText('服务已连接').waitFor({ state: 'attached' })
    await click('选择战役')
    await p.locator('.operation-list button').filter({ hasText: '桥头反击战' }).click()
    await click('开始推演')
    await map.waitFor({ timeout: 20000 })
    if (await btn('关闭敌情通知').count()) await click('关闭敌情通知')
    await click('按战区编组')
    await click('确认编组')
    await btn('选择第一集团军').waitFor()
    await p.keyboard.press('1')
    await p.locator('.formation-head').filter({ hasText: '第一集团军' }).waitFor()
    await click('恢复全景')
    await p.waitForTimeout(450)
    await draw('f', 1, [5, 9], [6, 9])
    await draw('Shift+a', 2, [4, 8])
    await draw('Shift+f', 3, [4, 8])
    await draw('Shift+a', 4, [4, 6])
    if (lastPlan !== '[[140,141],[122],[122],[88]]') throw Error('Wrong lines on the drill map')
    await p.mouse.move(54, 30)
    await p.locator('.toast').first().waitFor({ state: 'hidden' })
    await p.screenshot({ path: 'output/playwright/v5-drill.png' })
    await click('8倍速')
    await p.locator('.result h2').waitFor({ timeout: 47000 })
    const outcome = await p.locator('.result h2').innerText()
    const time = await p.locator('.result p').innerText()
    if (!outcome.includes('协约国获胜') || !time.includes('08:21')) {
      throw Error('Unexpected end of exercise: ' + time)
    }
    // 八倍速的每个快照包含最多八个战场分钟，核对换线顺序，不把快照分钟当成实际换线分钟。
    const transitions = events
      .filter(([minute, action]) => minute > 0 && action !== 'bridge')
      .map(([, action, lines]) => action + lines.length)
    if (transitions.join() !== 'attack3,defend2,attack1') throw Error('Automatic phase change was skipped')
    if (owner !== 'blue' || lastPlan !== '[[88]]') throw Error('Final order not reached')
    await p.screenshot({ path: 'output/playwright/v5-drill-result.png' })
    if (errors.length) throw Error(errors.join(' | '))
    return [events, outcome, time]
  } catch (e) {
    await p.screenshot({ path: 'output/playwright/v5-drill-error.png' })
    throw Error(e.message + ' | ' + JSON.stringify(events) + ' | ' + errors.join(' / '))
  } finally {
    if (await btn('结束对局并返回大厅').count()) {
      await click('结束对局并返回大厅')
      await p.locator('.foyer').waitFor()
    } else if (await btn('离开战场').count()) {
      await click('离开战场')
      await click('退出并释放席位')
      await p.locator('.foyer').waitFor()
    }
    await ctx.close()
  }
}
