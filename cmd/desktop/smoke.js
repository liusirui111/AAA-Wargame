window.addEventListener('load', async () => {
  if (location.protocol !== 'http:' || location.pathname !== '/') return
  const delay = (ms) => new Promise((r) => setTimeout(r, ms))
  const button = (text) =>
    [...document.querySelectorAll('button')].find(
      (b) => !b.disabled && (b.ariaLabel === text || b.textContent.trim() === text),
    )
  const wait = async (fn, reason) => {
    for (let n = 0; n < 120; n++) {
      const v = fn()
      if (v) return v
      await delay(90)
    }
    throw Error(reason)
  }
  const click = async (text) => (await wait(() => button(text), 'Missing button ' + text)).click()
  const west = '马恩河大会战'
  const east = '东线战争'
  const lobby = async (operation) => {
    await wait(() => document.querySelector('.foyer .intro h1')?.textContent.trim() === operation &&
      !!document.querySelector('.foyer-east') === (operation === east) &&
      button(operation === east ? '切换西线' : '切换东线') && button('开始推演'),
      operation === east ? 'Eastern lobby not ready' : 'Western lobby not ready')
    if (button('继续上局')) throw Error('Released seat can still be resumed')
  }
  let room, welcome, activeSocket
  const WebSocket = window.WebSocket
  // 仅读取实际收到的快照，游戏指令仍由界面按钮发送。
  window.WebSocket = class extends WebSocket {
    constructor(...args) {
      super(...args)
      activeSocket = this
      room = welcome = undefined
      this.addEventListener('message', ({ data }) => {
        if (activeSocket !== this) return
        const message = JSON.parse(data)
        if (message.type === 'state') room = message
        if (message.type === 'welcome') welcome = message
      })
    }
  }
  const board = async (operation, solo = true) => {
    const canvas = await wait(() => document.querySelector('.battle .map-view canvas'), 'No battle canvas')
    await delay(1100)
    if (
      canvas.width < 200 || room?.solo !== solo || room.state.name !== operation ||
      !welcome?.id || welcome.code !== room.code ||
      !document.querySelector('.operation strong')?.textContent.includes(operation)
    )
      throw Error('Invalid board')
    const rect = canvas.getBoundingClientRect()
    if (document.visibilityState !== 'visible' || rect.width < 200 || rect.height < 180)
      throw Error('Battle window is hidden or has no display area')
    if (document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) !== canvas)
      throw Error('Battle canvas is obscured')
    const ctx = canvas.getContext('2d')
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data
    const colors = new Set()
    for (let i = 0; i < pixels.length; i += 4 * 127)
      colors.add(pixels[i] + pixels[i + 1] * 256 + pixels[i + 2] * 65536)
    if (colors.size < 100) throw Error('Battle map did not render')
  }
  const release = async () => {
    await click('离开战场')
    await click('退出并释放席位')
    await wait(() => document.querySelector('.foyer'), 'Room did not close')
    if (button('继续上局')) throw Error('Released seat can still be resumed')
  }
  const enterText = (input, text) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, text)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }
  const customizeRules = async () => {
    const setup = await wait(() => document.querySelector('.settlement-setup'), 'Missing settlement setup')
    setup.open = true
    for (const [key, value] of [['scoreTarget', '80'], ['timeLimit', '240']]) {
      const select = setup.querySelector('select[id$="-' + key + '"]')
      if (!select) throw Error('Missing custom rule ' + key)
      select.value = 'custom'
      select.dispatchEvent(new Event('change', { bubbles: true }))
      const input = await wait(() => select.closest('.settlement-setting').querySelector('input'),
        'Missing numeric rule ' + key)
      enterText(input, value)
      await wait(() => input.value === value && input.getAttribute('aria-invalid') === 'false',
        'Invalid custom rule ' + key)
    }
    setup.open = false
  }
  const previewRules = async (code) => {
    const host = welcome.id
    await click('离开战场')
    await click('保留席位并返回大厅')
    try {
      await click('使用房间码加入')
      const input = await wait(() => document.querySelector('.foyer input[maxlength="6"]'), 'Missing room code input')
      if (button('加入战局')) throw Error('Join enabled before rule preview')
      enterText(input, code)
      const preview = await wait(() => document.querySelector('.settlement-preview'), 'Online rule preview failed')
      const endpoint = new URL('./online/room-rules?code=' + code, location.href)
      const values = [...preview.querySelectorAll('dd')].map(el => el.textContent.trim())
      if (!performance.getEntriesByName(endpoint.href).some(entry => entry.initiatorType === 'fetch') ||
          preview.querySelector('strong')?.textContent !== east ||
          values.length !== 2 || values[0] !== '80 分' || !values[1].includes('240 分钟') ||
          !preview.textContent.includes('中枢') || !button('加入战局'))
        throw Error('Public rule preview does not match the created room')
    } finally {
      // 自检始终复用原房主席位，预览失败时也返回战场执行外层的释放流程。
      await click('继续上局')
      await wait(() => document.querySelector('.battle'), 'Could not resume the verification room')
    }
    if (room.code !== code || welcome.id !== host || room.players.length !== 1)
      throw Error('Preview changed room membership')
  }
  const online = async (operation) => {
    await click('多人联机')
    if (operation === east) await customizeRules()
    await click('创建房间')
    await wait(() => document.querySelector('.battle'), 'Online room did not open')
    try {
      await board(operation, false)
      if (!document.querySelector('.join-code span')?.textContent.trim())
        throw Error('Missing shared room code')
      if (operation === east) {
        if (room.rules !== 6 || room.state.theater !== 'east')
          throw Error('Online service did not start an Eastern multiplayer room')
        const rules = room.state.settlement
        if (rules?.scoreTarget !== 80 || rules.timeLimit !== 240 || room.state.victoryTarget !== 70 ||
            !/^[A-HJ-NP-Z2-9]{6}$/.test(room.code) || room.code !== welcome.code)
          throw Error('Online room did not lock custom settlement options')
        await previewRules(room.code)
      }
    } finally {
      await release()
    }
    await click('单人推演')
    await lobby(operation)
  }
  const testEast = async () => {
    await click('开始推演')
    await board(east)
    await wait(() => room?.state, 'No Eastern game snapshot')
    const { state, code, rules } = room
    const player = welcome?.id
    if (!player) throw Error('No Eastern player seat was assigned')
    if (rules !== 6 || state.theater !== 'east' || state.width !== 96 || state.height !== 64 ||
        state.cells.length !== 96 * 64 || state.victoryTarget !== 70 || state.minute !== 0 || room.speed !== 0)
      throw Error('Invalid Eastern opening snapshot')
    if (document.querySelector('.clock small')?.textContent !== '1914.08.17')
      throw Error('Wrong Eastern opening date')
    const tally = [...document.querySelectorAll('.vp-tally b')].map((el) => el.textContent)
    if (tally.join(',') !== '50,50' || document.querySelector('.vp-target')?.textContent.trim() !== '目标 70')
      throw Error('Wrong Eastern victory score')

    const atlas = new URL('./east-miniatures.png', location.href).href
    await wait(() => performance.getEntriesByName(atlas).some((entry) => entry.initiatorType === 'img'),
      'Battle did not load the Eastern miniature atlas')
    const figures = new Image()
    figures.src = atlas
    await figures.decode()
    if (figures.naturalWidth !== 1536 || figures.naturalHeight !== 1024)
      throw Error('Invalid Eastern miniature atlas')
    await click('微缩兵模')
    await wait(() => button('微缩兵模')?.ariaPressed === 'false', 'Model toggle failed')
    await click('微缩兵模')
    await wait(() => button('微缩兵模')?.ariaPressed === 'true', 'Model restore failed')

    await click('部队')
    const sectors = [...document.querySelectorAll('.sector-picker button')]
    if (sectors.map((el) => el.textContent.replace(/\s*\d+\s*$/, '').trim()).join(',') !== '全军,北线,中线,南线')
      throw Error('Eastern theater sectors are missing')
    sectors[2].click()
    await wait(() => sectors[2].ariaPressed === 'true', 'Middle sector selection failed')
    await click('按战区编组')
    await click('确认编组')
    await wait(() => document.querySelectorAll('.formation-slot').length === 3, 'Eastern sector organization failed')
    await click('选择第二集团军')
    await click('将军模式')
    await click('主攻')
    await wait(() => document.querySelector('.mission-caption'), 'Eastern command preview is missing')
    await click('下达军令')
    await wait(() => document.querySelector('.formation-head small')?.textContent === '进攻',
      'Eastern army did not receive its order')

    await click('开始推进')
    await wait(() => room.speed === 1 && room.state.minute > 0, 'Eastern game clock did not advance')
    await click('暂停')
    await wait(() => room.speed === 0 && button('暂停')?.ariaPressed === 'true', 'Eastern game did not pause')
    const pausedAt = room.state.minute
    await delay(1250)
    if (room.state.minute !== pausedAt) throw Error('Eastern game advanced while paused')
    await click('离开战场')
    await click('保留席位并返回大厅')
    await click('继续上局')
    await board(east)
    if (room.code !== code || welcome?.id !== player || room.state.minute !== pausedAt || room.speed !== 0)
      throw Error('Eastern seat restored the wrong game state')
    await release()

    await click('开始推演')
    await board(east)
    await click('离开战场')
    await click('主动投降')
    await wait(() => document.querySelector('dialog[aria-label="确认投降"][open]'),
      'Eastern surrender confirmation is missing')
    if (room.state.winner || room.state.surrendered) throw Error('Surrender executed without confirmation')
    await click('取消')
    await wait(() => !document.querySelector('dialog[aria-label="确认投降"][open]'),
      'Eastern surrender confirmation did not close')
    if (room.state.winner || room.state.surrendered) throw Error('Cancelling surrender ended the game')
    await click('离开战场')
    await click('主动投降')
    await click('确认投降')
    await wait(() => room.state.surrendered === 'blue' && room.state.winner === 'red' &&
      document.querySelector('.result h2')?.textContent === '德奥联军获胜',
      'Eastern surrender did not settle the battle')
    await click('结束对局并返回大厅')
    await lobby(east)
  }
  const testWest = async () => {
    await click('开始推演')
    await board(west)
    const figures = new Image()
    figures.src = './miniatures.png'
    await figures.decode()
    if (figures.naturalWidth !== 1536 || figures.naturalHeight !== 1024) throw Error('Invalid miniature atlas')
    await click('微缩兵模')
    await wait(() => button('微缩兵模')?.ariaPressed === 'false', 'Model toggle failed')
    await click('微缩兵模')
    await wait(() => button('微缩兵模')?.ariaPressed === 'true', 'Model restore failed')
    await click('据点')
    const train = await wait(
      () => document.querySelector('button[aria-label$="征兵"]:enabled'),
      'No controlled town',
    )
    train.click()
    await wait(
      () =>
        document.querySelector('progress, [role=progressbar]') ||
        document.body.textContent.includes('步兵训练中'),
      'No active recruitment',
    )
    await click('部队')
    document.querySelector('.unit-row').click()
    await click('任命将领')
    document.querySelector('dialog button[aria-label^="任命"]:enabled').click()
    await wait(() => document.querySelector('button[aria-label^="任命将领，"]'), 'No general assigned')
    await click('8倍速')
    await wait(() => document.querySelector('.clock b').textContent !== '06:00', 'Game clock stopped')
    await click('暂停')
    await click('离开战场')
    await click('保留席位并返回大厅')
    await click('继续上局')
    await board(west)
    await release()
    await click('开始推演')
    await board(west)
    await click('全选')
    await click('创建集团军')
    const appointment = await wait(() => document.querySelector('.staff-army-appoint'), 'Army formation failed')
    appointment.click()
    const officer = await wait(
      () => document.querySelector('dialog button[aria-label^="任命"]:enabled'),
      'No available general',
    )
    officer.click()
    await wait(
      () => document.querySelector('.staff-army-appoint')?.textContent.includes('莱昂'),
      'Army appointment failed',
    )
    await click('防线')
    await wait(() => document.querySelector('.draw-banner'), 'Front line mode missing')
    await click('取消绘制')
    await click('管理编制')
    await click('解散集团军')
    await click('确认解散')
    await wait(() => !document.querySelector('.formation-slot'), 'Army disband failed')
    await click('按战区编组')
    await click('确认编组')
    await wait(() => document.querySelectorAll('.formation-slot').length === 3, 'Sector organization failed')
    await wait(
      () => document.querySelector('.fire-switch[aria-pressed="true"]'),
      'Automatic artillery is not enabled at startup',
    )
    await click('全军自动炮击')
    await wait(
      () => document.querySelector('.fire-switch[aria-pressed="false"]'),
      'Global artillery shutdown failed',
    )
    await click('全军自动炮击')
    await wait(
      () => document.querySelector('.fire-switch[aria-pressed="true"]'),
      'Global artillery toggle failed',
    )
    await click('选择第二集团军')
    await click('本军自动炮击')
    await wait(
      () => document.querySelector('.fire-switch[aria-pressed="false"]'),
      'Army artillery toggle failed',
    )
    await wait(
      () => /^第二集团军 · [1-9]\d* 支$/.test(document.querySelector('.formation-head h3')?.textContent),
      'Sector selection failed',
    )
    await click('将军模式')
    await click('主攻')
    await click('展开')
    await wait(() => document.querySelector('.mission-caption'), 'No objective preview')
    await click('下达军令')
    await wait(
      () => document.querySelector('.formation-head small')?.textContent === '进攻',
      'Mission order was not received',
    )
    await click('固守')
    await click('取消预案')
    await wait(() => !document.querySelector('.mission-caption'), 'Mission preview not cancelled')
    await click('固守')
    await click('排在当前计划之后')
    await click('追加军令')
    await wait(
      () => document.querySelectorAll('.order-stage').length === 2 && document.querySelector('.stage-status'),
      'Appended mission missing',
    )
    await click('强攻战法')
    await wait(() => button('强攻战法')?.ariaPressed === 'true', 'Posture did not change')
    await click('撤回末段')
    await wait(() => document.querySelectorAll('.order-stage').length === 1, 'Undo stage failed')
    await release()
  }
  try {
    await wait(() => document.querySelector('.status.ready'), 'Local service not ready')
    await lobby(west)
    await click('全屏')
    await click('退出全屏')
    await testWest()
    await lobby(west)
    await click('切换东线')
    await lobby(east)
    await testEast()
    if (window.testOnline) await online(east)
    await click('切换西线')
    await lobby(west)
    if (window.testOnline) {
      await online(west)
      await delay(400)
    }
    window.testOutcome('ok')
  } catch (e) {
    window.testOutcome(String(e.message))
  }
})
