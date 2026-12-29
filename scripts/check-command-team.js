async (page) => {
  const base = new URL('./', page.url()).href
  const clients = []
  const failures = []
  const click = (p, name) => p.getByRole('button', {name, exact:true}).click()
  const open = async (name, room = '') => {
    const context = await page.context().browser().newContext({viewport:{width:1440, height:900}})
    const p = await context.newPage()
    clients.push(p)
    p.setDefaultTimeout(9000)
    p.on('pageerror', e => failures.push(e.message))
    await p.goto(base + (room ? '?room=' + room : ''))
    await p.getByText('服务已连接').waitFor({state:'attached'})
    if (!room) await click(p, '多人联机')
    await p.locator('form input').first().fill(name)
    await click(p, '协约国')
    await click(p, room ? '加入战局' : '创建房间')
    await p.locator('.map-view canvas').waitFor()
    await click(p, '将军模式')
    return p
  }
  const mode = (p, text) => p.locator('.formation-head small', {hasText:text}).waitFor()
  try {
    const host = await open('西翼参谋')
    const ally = await open('中央参谋', await host.locator('.join-code span').innerText())
    await click(host, '一键分区建军')
    await click(host, '确认编组')
    for (const p of clients) {
      await click(p, '指挥第二集团军')
      await mode(p, '待命')
    }
    await click(host,'主攻')
    await host.locator('.mission-caption').waitFor()
    if (await ally.locator('.mission-caption').count()) throw Error('Draft disclosed to ally')
    await click(ally,'固守')
    await click(ally,'下达军令')
    await mode(host,'布防')
    await host.locator('.mission-caption').waitFor({state:'hidden'})
    if (await host.getByRole('button',{name:'下达军令'}).count()) throw Error('Stale mission can still be signed')
    await click(host,'主攻')
    await click(host,'展开')
    await click(host,'下达军令')
    await mode(ally,'进攻')
    await ally.reload()
    await ally.locator('.map-view canvas').waitFor()
    await click(ally,'将军模式')
    await mode(ally,'进攻')
    if (failures.length) throw Error(failures.join(' | '))
    return 'Private preview, allied order, stale draft invalidation, shared attack and reconnect passed'
  } finally {
    for (const p of clients.reverse()) {
      if (await p.getByRole('button', {name:'离开战场'}).count()) {
        await click(p,'离开战场')
        await click(p,'退出并释放席位')
        await p.locator('.foyer').waitFor()
      }
      await p.context().close()
    }
  }
}
