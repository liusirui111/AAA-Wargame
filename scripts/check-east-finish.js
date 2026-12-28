async (page) => {
  const outputs = 'output/playwright/east-finish/'
  const check = (truth, message) => { if (!truth) throw Error(message) }
  const lobby = page.locator('.foyer')
  const battle = page.locator('.battle')
  const result = page.getByRole('dialog', { name: '战役结算', exact: true })
  const replay = page.getByRole('main', { name: '战役复盘', exact: true })
  const button = (name, scope = page) => scope.getByRole('button', { name, exact: true })
  const shot = (name) => page.screenshot({
    path: outputs + name + '.png',
    animations: 'disabled',
    mask: [page.locator('.join-code, .invite, .room-code, [data-room-code]')],
  })
  const trace = () => page.evaluate(() => window.readEastFinishTrace())
  const names = { blue: '俄军', red: '德奥联军', draw: '平局' }

  // 跨多次 CLI 调用保留观测记录，浏览器连接和服务器状态保持原样。
  if (await lobby.isVisible()) {
    check(/^http:\/\/127\.0\.0\.1:19376\//.test(page.url()), 'Use the isolated loopback service')
    const notes = { outgoing: {}, snapshots: [], errors: [], screenshot: null }
    await page.exposeFunction('readEastFinishTrace', (saved) => {
      if (saved) notes.screenshot = saved
      return notes
    })
    page.on('pageerror', (error) => notes.errors.push(error.message))
    page.on('websocket', (socket) => {
      socket.on('framesent', ({ payload }) => {
        const { type } = JSON.parse(String(payload))
        notes.outgoing[type] = (notes.outgoing[type] ?? 0) + 1
      })
      socket.on('framereceived', ({ payload }) => {
        const frame = JSON.parse(String(payload))
        if (frame.type !== 'state') return
        const { state: s, speed, rules, solo } = frame
        const score = { blue: 0, red: 0 }
        const towns = { blue: 0, red: 0 }
        const falls = { blue: 0, red: 0 }
        const heads = { blue: 0, red: 0 }
        for (const cell of s.cells) {
          if (!cell.objective) continue
          if (cell.owner) {
            score[cell.owner] += cell.vp || 1
            towns[cell.owner]++
          }
          if (!cell.hq) continue
          heads[cell.hq]++
          if (cell.owner && cell.owner !== cell.hq) falls[cell.hq]++
        }
        notes.snapshots.push({
          minute: s.minute, winner: s.winner, speed, score, towns, falls, heads, rules, solo,
          holdSide: s.holdSide, holdMinutes: s.holdMinutes,
          theater: s.theater, target: s.victoryTarget, surrendered: s.surrendered || '',
          reason: s.winner ? s.events?.at(-1)?.text ?? '' : '',
          units: s.units.length,
          friendly: s.units.filter(u => u.side === 'blue').length,
          allVisible: s.visible?.every(Boolean) ?? false,
        })
      })
    })
    await page.setViewportSize({ width: 1520, height: 960 })
    await page.getByText('服务已连接', { exact: true }).waitFor({ state: 'attached' })
    await button('选择战役').click()
    await page.getByRole('dialog', { name: '选择战役' }).getByRole('button', { name: /东线战争/ }).click()
    await lobby.getByRole('heading', { name: '东线战争', exact: true }).waitFor()
    await button('俄军', lobby).click()
    await button('开始推演', lobby).click()
    await battle.locator('.map-view canvas').waitFor({ timeout: 25_000 })
    const open = (await trace()).snapshots[0]
    check(open?.theater === 'east' && open.rules === 6 && open.solo && open.target === 70 &&
      open.speed === 0 && open.minute === 0 && open.score.blue === 50 && open.score.red === 50 &&
      open.heads.blue === 3 && open.heads.red === 3, 'Opening rules or score do not match the official eastern scenario')
    await button('8倍速', battle).click()
    await battle.locator('button[aria-label="8倍速"][aria-pressed="true"]').waitFor()
    return { stage: 'started', opening: open }
  }

  let sample
  const until = Date.now() + 28_000
  while (Date.now() < until) {
    sample = await trace()
    const last = sample.snapshots.at(-1)
    if (last.winner || last.minute >= 1200) break
    if (!sample.screenshot && last.minute >= 128) {
      await shot('before-finish')
      await page.evaluate((minute) => window.readEastFinishTrace(minute), last.minute)
    }
    await page.waitForTimeout(500)
  }

  function majority(snapshots) {
    let started = null
    let firstBeyond = null
    let best = 0
    for (const f of snapshots) {
      if (f.winner) break
      const side = f.towns.blue > 15 ? 'blue' : f.towns.red > 15 ? 'red' : null
      if (started?.side !== side) started = side ? { side, minute: f.minute } : null
      if (!started) continue
      const span = f.minute - started.minute
      best = Math.max(best, span)
      if (span >= 120 && !firstBeyond) firstBeyond = { ...started, verifiedAt: f.minute, towns: f.towns, score: f.score }
    }
    return { longest: best, firstBeyond }
  }

  const frames = sample.snapshots
  const last = frames.at(-1)
  const progress = majority(frames)
  if (!last.winner && last.minute < 1200) {
    return { stage: 'running', last, progress, screenshot: sample.screenshot }
  }

  const errors = []
  let replayCheck = null
  let clockStopped = false
  let released = false
  try {
    if (last.winner) {
      await result.waitFor()
      await shot('settlement')
      check(last.speed === 0 && !last.surrendered, 'Result did not stop or was a voluntary surrender')
      const byPoints = last.score[last.winner] >= 70 && /胜利点|分目标/.test(last.reason)
      const other = last.winner === 'blue' ? 'red' : 'blue'
      const byHeadquarters = last.heads[other] === last.falls[other] && /被迫投降|全部战略中枢/.test(last.reason)
      check(byPoints || byHeadquarters, 'Eastern AI did not win by points or forced surrender: ' + last.reason)
      check(frames.every(f => !f.holdSide && f.holdMinutes === 0), 'Eastern battle used the legacy majority clock')
      check(last.allVisible, 'The terminal frame did not reveal the whole battlefield')
      const clock = await battle.locator('.clock').innerText()
      await page.waitForTimeout(1700)
      const atRest = (await trace()).snapshots.at(-1)
      clockStopped = clock === await battle.locator('.clock').innerText() &&
        atRest.minute === last.minute && atRest.speed === 0 && await button('8倍速', battle).isDisabled()
      check(clockStopped, 'Terminal clock did not stay paused')
      const heading = await result.locator('.result h2').innerText()
      check(heading === names[last.winner] + '获胜', 'The displayed winner differs from the server')
      check((await result.locator('.result p').innerText()).includes(last.reason), 'The displayed reason differs from the server')
      await button('战役复盘', result).click()
      await replay.locator('.replay-map canvas').waitFor({ timeout: 25_000 })
      await button('终局全图', replay).click()
      check(await button('终局全图', replay).getAttribute('aria-pressed') === 'true', 'Replay did not switch to the terminal view')
      const replayClock = (await replay.locator('.replay-time time').innerText()).replace(/\s+/g, ' ').trim()
      check(replayClock === clock.replace(/\s+/g, ' ').trim(), 'Replay and battle show different terminal times')
      const sides = {}
      for (const side of ['blue', 'red']) {
        const rows = replay.locator('.replay-force.' + side + ' dl div')
        sides[side] = {
          score: (await rows.nth(0).locator('dd').innerText()).trim(),
          fallen: (await rows.nth(1).locator('dd').innerText()).trim(),
        }
        check(sides[side].score.replace(/\s+/g, '') === last.score[side] + '/70', 'Replay score does not match the terminal frame')
        check(sides[side].fallen.replace(/\s+/g, '') === last.falls[side] + '/' + last.heads[side], 'Replay headquarters do not match the terminal frame')
      }
      const timeline = replay.getByRole('slider', { name: '复盘时间轴' })
      check(await timeline.getAttribute('aria-valuetext'), 'Replay does not show a recorded timeline')
      replayCheck = { time: replayClock, sides, frame: await timeline.getAttribute('aria-valuetext') }
      await button('返回战场', replay).click()
    } else {
      await shot('minute-1200')
    }
  } catch (error) {
    errors.push(error.message)
  } finally {
    if (await replay.isVisible()) await button('返回战场', replay).click()
    if (await result.isVisible()) {
      await button('结束对局并返回大厅', result).click()
    } else {
      await button('离开战场', battle).click()
      await button('退出并释放席位', page.getByRole('dialog', { name: '离开战场' })).click()
    }
    await lobby.waitFor()
    released = (await trace()).outgoing.leave === 1
  }
  const audit = await trace()
  if (audit.errors.length) errors.push(...audit.errors)
  const extra = Object.keys(audit.outgoing).filter(type => !['create', 'speed', 'leave'].includes(type))
  if (extra.length) errors.push('Unexpected player commands: ' + extra.join(', '))
  if (!released) errors.push('The player did not send the leave command')
  return {
    stage: last.winner ? 'finished' : 'limit', last, progress, clockStopped, replay: replayCheck, released,
    outgoing: audit.outgoing, errors, screenshot: audit.screenshot,
    samples: frames.filter((f, i) => (i === 0 || f.minute > frames[i - 1].minute) && (f.minute % 120 === 0 || f.winner))
      .map(({ minute, score, towns, falls, friendly }) => ({ minute, score, towns, falls, friendly })),
  }
}
