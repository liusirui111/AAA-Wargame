import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { build } from 'esbuild'

// 两个独立页面上下文执行实际会话入口，替换网络层，避免本机和公网请求。
const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('./session.ts', import.meta.url))],
  format: 'iife',
  globalName: 'session',
  bundle: true,
  write: false,
  jsx: 'automatic',
})

function session(desktop, fetch) {
  const context = {
    URL,
    location: new URL('https://test.invalid/front/?room=ABC234'),
    window: Object.assign(new EventTarget(), desktop ? { frontDesktop: 'https://online.invalid/' } : {}),
    fetch,
  }
  runInNewContext(outputFiles[0].text, context)
  return context.session
}

const rules = {
  rules: 6,
  scenarioName: '东线战争',
  victoryTarget: 70,
  hasHeadquarters: true,
  settlement: { scoreTarget: 0, timeLimit: 75, holdMinutes: 0 },
}
for (const [desktop, route, credentials] of [[false, 'api', 'omit'], [true, 'online', 'same-origin']]) {
  test('Room preview uses ' + route + ' with ' + credentials + ' credentials', async () => {
    const controller = new AbortController()
    const client = session(desktop, async (url, options) => {
      assert.equal(url.href, 'https://test.invalid/front/' + route + '/room-rules?code=ABC234')
      assert.equal(options.credentials, credentials)
      assert.equal(options.cache, 'no-store')
      assert.equal(options.signal, controller.signal)
      return { ok: true, json: async () => rules }
    })
    assert.deepEqual(await client.loadPublicSettlement('ABC234', controller.signal), rules)
  })
}

test('Incomplete preview cannot be displayed as default rules', async () => {
  const client = session(false, async () => ({ ok: true, json: async () => ({ ...rules, settlement: {} }) }))
  await assert.rejects(client.loadPublicSettlement('ABC234', new AbortController().signal), /Invalid room rules/)
})
