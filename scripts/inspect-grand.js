async page => {
  const button = name => page.getByRole('button',{name,exact:true})
  const click = name => button(name).click()
  const photo = async (name) => {
    await page.waitForTimeout(580)
    await page.screenshot({path:'output/playwright/'+name+'.png',animations:'disabled'})
  }
  await page.getByText('服务已连接',{exact:true}).waitFor()
  await page.waitForLoadState('networkidle')
  await photo('cover')
  await click('开始推演')
  await page.locator('.map-view canvas').waitFor()
  try {
    await page.locator('.preview-mini-viewport').waitFor()
    if(await button('关闭敌情通知').isVisible())await click('关闭敌情通知')
    await page.waitForLoadState('networkidle')
    await photo('grand')
    await click('恢复全景')
    await page.locator('.full-view').waitFor()
    await photo('grand-full')
    const sector = page.locator('.sector-picker button')
    for(const i of [1,2,3,0]) {
      const count = Number(await sector.nth(i).locator('b').innerText())
      await sector.nth(i).click()
      if(await page.locator('.unit-row').count()!==count)throw Error('Sector roster does not match its heading')
      await page.locator('.preview-mini-map').waitFor()
    }
    await page.locator('.unit-row',{hasText:'英军拉费泰侦骑队'}).click()
    await click('任命将领')
    await photo('officers')
    await click('任命莱昂·瓦勒纳')
    await page.locator('.staff-appoint',{hasText:'莱昂·瓦勒纳'}).waitFor()
    await click('展开侦察')
    await page.locator('.readout-name',{hasText:'侦察中'}).waitFor()
    await photo('scouting')
    await click('据点')
    await click('在拉尼征兵')
    await page.getByText('步兵训练中').waitFor()
    await photo('muster')
    return 'Sector rosters and focus, commander, scouting and recruitment passed'
  }finally{
    if(await page.locator('dialog[open]').count())await page.keyboard.press('Escape')
    await click('离开战场')
    await click('退出并释放席位')
    await page.locator('.foyer').waitFor()
  }
}
