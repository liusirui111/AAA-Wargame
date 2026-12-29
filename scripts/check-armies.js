async (page) => {
  const browser = page.context().browser()
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const p = await context.newPage()
  const errors = []
  p.setDefaultTimeout(8000)
  p.on('pageerror', (e) => errors.push(e.message))
  const button = (name) => p.getByRole('button', { name, exact: true })
  const click = (name) => button(name).click()
  const capture = async (name) =>
    p.screenshot({ path: 'output/playwright/army-' + name + '.png', animations: 'disabled' })
  const board = p.locator('.map-view canvas')
  const note = p.locator('.plan-note')
  const waitForMarch = () => p.locator('.army-overview [data-status=行军] b').filter({ hasText: /^[1-9][0-9]*$/ }).waitFor()
  const shortcut = (key) => p.keyboard.press(key)
  const fire = (state) => p.locator('.fire-switch[aria-pressed="' + state + '"]').waitFor()
  async function drag(points, frame) {
    const box = await board.boundingBox()
    const step = box.width / 21
    for (const [i, [x, y]] of points.entries()) {
      await p.mouse.move(box.x + box.width / 2 + x * step, box.y + box.height / 2 + y * step * 0.866, {
        steps: i === 0 ? 1 : 14,
      })
      if (i === 0) await p.mouse.down()
    }
    if (frame) await capture(frame)
    await p.mouse.up()
  }
  try {
    await p.goto(new URL('./', page.url()).href)
    await p.getByText('服务已连接').waitFor({ state: 'attached' })
    await click('开始推演')
    await board.waitFor()
    await p.waitForTimeout(520)
    await fire('true')
    if ((await p.locator('.unit-row').filter({ hasText: '自动炮击' }).count()) !== 5)
      throw Error('Opening batteries are not all enabled')
    await click('全军自动炮击')
    await fire('false')
    if (await p.locator('.unit-row').filter({ hasText: '自动炮击' }).count())
      throw Error('Global disable left an active battery')
    await click('全军自动炮击')
    await fire('true')
    const battery = p.locator('.unit-row').filter({ hasText: '炮兵' }).first()
    if ((await p.locator('.unit-row').filter({ hasText: '自动炮击' }).count()) !== 5)
      throw Error('Global battery order failed')
    await shortcut('t')
    await fire('false')
    await drag(
      [
        [-6.2, 0.25],
        [1.8, 5.3],
      ],
      'box',
    )
    await button('创建集团军').waitFor()
    const selected = await p.locator('.formation-head h3').textContent()
    if (parseInt(selected.match(/\d+/)[0]) < 3) throw Error('Rectangle missed units')
    await click('所选自动炮击')
    await fire('true')
    await shortcut('g')
    await click('详情')
    const officer = p.locator('.staff-army-appoint')
    await officer.click()
    await capture('officers')
    await p.locator('dialog button[aria-label^="任命"]:enabled').first().click()
    await p.locator('dialog').waitFor({ state: 'hidden' })
    await p.waitForFunction(
      () => !document.querySelector('.staff-army-appoint')?.textContent.includes('未任命'),
    )
    const general = await officer.textContent()
    await click('本军自动炮击')
    await fire('false')
    await shortcut('t')
    await fire('true')
    await shortcut('f')
    await p.locator('.draw-banner').waitFor()
    await drag(
      [
        [-5, 2],
        [-2, 1],
        [1.5, 2],
      ],
      'draw',
    )
    await waitForMarch()
    await capture('defense')
    await click('进攻线')
    await drag([
      [-4, -1.7],
      [-1.5, -3],
      [1.5, -2.5],
      [3, -2],
    ])
    await p.locator('.formation-head').getByText('进攻', { exact: true }).waitFor()
    await p.waitForTimeout(420)
    await capture('offensive')
    const orders = await note.textContent()
    await click('暂停计划')
    await click('恢复计划')
    await button('暂停计划').waitFor()
    await shortcut('Escape')
    await fire('mixed')
    await battery.click()
    await click('本部自动炮击')
    await fire('true')
    await capture('fire')
    await shortcut('1')
    await officer.waitFor()
    await shortcut('a')
    await p.locator('.draw-banner').waitFor()
    await board.click({ button: 'right' })
    await p.locator('.draw-banner').waitFor({ state: 'hidden' })
    const member = p.locator('.unit-row:has(.division-badge)').first()
    await member.click()
    await button('停止行军').click()
    await shortcut('1')
    await click('全军归队 1')
    await button('全军归队 1').waitFor({ state: 'hidden' })
    await click('8倍速')
    await shortcut('f')
    await drag([
      [-4, 1],
      [0, 1],
      [3, 0.5],
    ])
    await waitForMarch()
    await p.waitForTimeout(1500)
    await click('暂停')
    await p.reload()
    await board.waitFor()
    await click('选择第一集团军')
    await waitForMarch()
    if ((await officer.textContent()) !== general) throw Error('General lost on reconnect')
    await fire('true')
    await shortcut('Control+a')
    await click('编入第一集团军')
    await officer.waitFor()
    await p.setViewportSize({ width: 1100, height: 700 })
    await capture('control')
    await click('管理编制')
    await click('解散集团军')
    await click('确认解散')
    await button('选择第一集团军').waitFor({ state: 'hidden' })
    await click('全选')
    await click('进攻线')
    await drag([
      [-3, 0],
      [3, 0],
    ])
    await officer.waitFor()
    await waitForMarch()
    const automatic = await note.textContent()
    await click('管理编制')
    await click('解散集团军')
    await click('确认解散')
    await click('按战区编组')
    await click('确认编组')
    await button('选择第三集团军').waitFor()
    const sectors = await p.locator('.formation-slot b').allTextContents()
    if (sectors.length !== 3 || sectors.reduce((sum, n) => sum + Number(n), 0) !== 26)
      throw Error('Unexpected sector strength')
    await shortcut('2')
    await p.locator('.formation-head h3').filter({ hasText: '第二集团军' }).waitFor()
    await shortcut('f')
    await drag([
      [-2, 1],
      [2, 1],
    ])
    await waitForMarch()
    await shortcut('3')
    await shortcut('a')
    await drag([
      [-3, -1],
      [2, -2],
    ])
    await waitForMarch()
    await p.setViewportSize({ width: 1440, height: 900 })
    await p.waitForTimeout(550)
    await capture('sectors')
    if (errors.length) throw Error(errors.join(' | '))
    return { selected, general, orders, automatic, sectors }
  } catch (err) {
    await capture('failure')
    throw err
  } finally {
    if (await p.locator('dialog').count()) await shortcut('Escape')
    if (await button('离开战场').count()) {
      await click('离开战场')
      await click('退出并释放席位')
      await p.locator('.foyer').waitFor()
    }
    await context.close()
  }
}
