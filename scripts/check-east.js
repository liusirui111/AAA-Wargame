async (page) => {
  const context = await page.context().browser().newContext({ viewport: { width: 1520, height: 960 } })
  const p = await context.newPage()
  p.setDefaultTimeout(9000)
  const button = (name, scope = p) => scope.getByRole('button', { name, exact: true })
  const dialog = (name) => p.getByRole('dialog', { name, exact: true })
  const day = /1914\s*(?:年\s*|[.\/-])0?8\s*(?:月\s*|[.\/-])17/
  const field = p.locator('.battle .map-view canvas')
  const result = dialog('战役结算')
  const preview = p.locator('.preview-screen')
  const foyer = p.locator('.foyer')
  const replay = p.getByRole('main', { name: '战役复盘' })
  const shot = name => p.screenshot({
    path: 'output/playwright/v6-05-' + name + '.png',
    animations: 'disabled',
    maskColor: '#132321',
    mask: [p.locator('.join-code'), p.locator('.invite')],
  })
  let pageErrors = 0
  let ballotsSent = 0
  p.on('pageerror', () => pageErrors++)
  p.on('websocket', ws => ws.on('framesent', ({ payload }) => {
    try {
      if (JSON.parse(String(payload)).type === 'surrender') ballotsSent++
    } catch {}
  }))

  try {
    await p.goto(new URL('./', page.url()).href)
    await p.getByText('服务已连接').waitFor({ state: 'attached' })
    await button('选择战役').click()
    await dialog('选择战役').getByRole('button', { name: /东线战争/ }).click()
    await foyer.getByRole('heading', { name: '东线战争', exact: true }).waitFor()
    await foyer.locator('.overline', { hasText: day }).waitFor()
    await foyer.locator('.facts', { hasText: /96\s*×\s*64/ }).waitFor()
    await shot('east-lobby')

    for (const [side, opponent] of [['德奥联军', '俄军'], ['俄军', '德奥联军']]) {
      await button(side, foyer).click()
      await button('战场预览').click()
      await preview.getByRole('heading', { name: '东线战争', exact: true }).waitFor()
      await preview.locator('.preview-title', { hasText: day }).waitFor()
      await preview.locator('.preview-sides .is-player', { hasText: side }).waitFor()
      await preview.locator('.preview-sides').getByText(opponent, { exact: true }).waitFor()
      await preview.locator('.preview-brief').getByText('70 分', { exact: true }).waitFor()
      await preview.locator('.preview-brief').getByText(/^6\s*座$/).waitFor()
      await preview.getByText('据点与中枢', { exact: true }).click()
      for (const name of ['俄军战略中枢', '德奥联军战略中枢']) {
        if ((await preview.locator(`.preview-cities [aria-label="${name}"]`).count()) !== 3)
          throw Error('Preview does not mark three headquarters for each side')
      }
      await preview.locator('canvas').first().waitFor()
      await button('返回大厅', preview).click()
    }

    await button('开始推演').click()
    await field.waitFor({ timeout: 25_000 })
    await p.locator('.clock small', { hasText: day }).waitFor()
    await p.locator('.clock b', { hasText: '06:00' }).waitFor()
    const tally = p.getByRole('region', { name: '胜利点战况' })
    await tally.getByRole('img', { name: /俄军\s*50\s*分.*德奥联军\s*50\s*分/ }).waitFor()
    await tally.getByText(/目标\s*70/).waitFor()
    if ((await tally.locator('.vp-bases b').allTextContents()).map(v => v.trim()).join(',') !== '0 / 3,0 / 3')
      throw Error('Opening headquarters counts are incorrect')

    await button('战略总图', tally).waitFor()
    await p.keyboard.press('m')
    const strategic = dialog('战略总图')
    await strategic.getByText('70 分获胜', { exact: true }).waitFor()
    if ((await strategic.getByRole('button', { name: /战略中枢$/ }).count()) !== 6)
      throw Error('Strategic map does not display six headquarters')
    const warsaw = strategic.getByRole('button', { name: /^华沙 · 俄军 · .*战略中枢$/ })
    await warsaw.click()
    if ((await warsaw.getAttribute('aria-pressed')) !== 'true') throw Error('Warsaw was not selected')
    await shot('east-strategy')
    await button('定位城市', strategic).click()
    await strategic.waitFor({ state: 'hidden' })
    const bounds = await field.boundingBox()
    if (!bounds) throw Error('Battle map is missing after location')
    await p.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2 - 1)
    await p.locator('.preview-hover').getByText('华沙', { exact: true }).waitFor()
    const models = button('微缩兵模')
    if ((await models.getAttribute('aria-pressed')) !== 'true') await models.click()
    await p.locator('button[aria-label="微缩兵模"][aria-pressed="true"]').waitFor()
    await button('放大地图').click()
    await shot('east-models-score')
    await button('按战区编组').click()
    await button('确认编组').click()
    for (const name of ['选择第一集团军', '选择第二集团军', '选择第三集团军'])
      await button(name).waitFor()

    async function confirmDialog() {
      await button('离开战场').click()
      await button('主动投降', dialog('离开战场')).click()
      const confirm = dialog('确认投降')
      await confirm.getByText(/俄军\s*·\s*主动投降/).waitFor()
      return confirm
    }

    const first = await confirmDialog()
    await button('取消', first).click()
    await first.waitFor({ state: 'hidden' })
    await field.waitFor()
    if (ballotsSent !== 0 || await result.isVisible()) throw Error('Cancelling surrender sent a vote or ended the match')
    const final = await confirmDialog()
    await button('确认投降', final).click()
    await result.getByRole('heading', { name: '德奥联军获胜', exact: true }).waitFor()
    await result.getByText(/俄军主动投降/).waitFor()
    await result.getByText(day).waitFor()
    if (ballotsSent !== 1) throw Error('Single-player confirmation did not send exactly one vote')
    await shot('east-solo-settlement')
    await button('战役复盘', result).click()
    await replay.getByRole('heading', { name: '东线战争', exact: true }).waitFor()
    await replay.locator('.replay-map canvas').waitFor({ timeout: 25_000 })
    await button('终局全图', replay).click()
    await replay.locator('.replay-time time', { hasText: day }).waitFor()
    await replay.locator('.replay-time').getByText(/俄军主动投降.*德奥联军获胜/).waitFor()
    await replay.getByText(/俄军主动投降/).first().waitFor()
    await shot('east-replay')
    await button('返回战场', replay).click()
    await button('结束对局并返回大厅', result).click()
    await foyer.getByRole('heading', { name: '东线战争', exact: true }).waitFor()
    if (pageErrors) throw Error('Unexpected page error during eastern battle')
    return 'Eastern preview, factions, date, points, strategy map, location, organization, surrender and replay passed'
  } catch (error) {
    await shot('east-failure')
    throw error
  } finally {
    // 失败时释放本次脚本创建的席位，关闭页面本身只会使席位离线。
    try {
      if (await replay.isVisible()) await button('返回战场', replay).click()
      if (await result.isVisible()) {
        await button('结束对局并返回大厅', result).click()
        await foyer.waitFor()
      } else if (await p.locator('.battle').isVisible()) {
        const open = p.locator('dialog[open]')
        if (await open.count()) await open.getByRole('button', { name: '关闭', exact: true }).click()
        await button('离开战场').click()
        await button('退出并释放席位', dialog('离开战场')).click()
        await foyer.waitFor()
      }
    } finally {
      await context.close()
    }
  }
}
