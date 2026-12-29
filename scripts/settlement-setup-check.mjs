import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const web = join(root, 'web')
const require = createRequire(join(web, 'package.json'))
const { build } = require('esbuild')
const { chromium } = require(process.env.WARGAME_PLAYWRIGHT_MODULE ?? 'playwright')

const { outputFiles } = await build({
  bundle: true,
  write: false,
  outdir: process.env.TEMP,
  entryNames: 'fixture',
  external: ['/marne.png', '/east-cover.png'],
  stdin: {
    resolveDir: web,
    sourcefile: 'settlement-fixture.tsx',
    loader: 'tsx',
    contents: `
import React, { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { easternFront } from './src/east'
import {
  createSettlementDraft, resolveSettlementDraft,
  SettlementSetup, SettlementJoinPreview,
} from './src/SettlementSetup'
import './src/style.css'

const legacy = {
  name: '旧图验证', width: 5, height: 1,
  cells: Array.from({ length: 5 }, (_, i) => ({
    terrain: 'town', objective: true, owner: i < 2 ? 'blue' : i > 2 ? 'red' : '',
  })),
  units: [{ at: 2, side:'blue' }, { at:4, side:'red' }],
}
const requests = window.previewRequests = []
const aborted = window.previewAborted = []
function loadPreview(code, signal) {
  requests.push(code)
  signal.addEventListener('abort', () => aborted.push(code), { once:true })
  return new Promise((resolve, reject) => {
    if (code === 'FIRST1') {
      window.finishOldPreview = () => resolve({
        scenarioName:'迟到的旧房间', hasHeadquarters:false, settlement:{ scoreTarget:0, timeLimit:0, holdMinutes:120 },
      })
      return
    }
    if (code === 'MISSIN' && requests.filter((x) => x === code).length === 1) {
      reject(Error('Room not found'))
      return
    }
    resolve(code === 'LEGACY'
      ? { scenarioName:'马恩河房间', hasHeadquarters:false, settlement:{ scoreTarget:0, timeLimit:65, holdMinutes:120 } }
      : { scenarioName:'东线房间', victoryTarget:70, hasHeadquarters:true, settlement:{ scoreTarget:0, timeLimit:0, holdMinutes:0 } })
  })
}
function Fixture() {
  const [draft, setDraft] = useState(createSettlementDraft)
  const [east, setEast] = useState(false)
  const [code, setCode] = useState('')
  const scenario = east ? easternFront : legacy
  const result = resolveSettlementDraft(scenario, draft)
  return <>
    <button type="button" onClick={() => { setEast(!east); setDraft(createSettlementDraft()) }}>切换剧本</button>
    <form onSubmit={(e) => { e.preventDefault(); window.sent = result.valid ? JSON.stringify(result.settlement ?? {}) : null }}>
      <SettlementSetup scenario={scenario} draft={draft} onChange={setDraft} />
      <button disabled={!result.valid}>开始推演</button>
    </form>
    <label>房间码 <input value={code} onChange={(e) => setCode(e.target.value)} /></label>
    <SettlementJoinPreview code={code} loadPreview={loadPreview} />
  </>
}
createRoot(document.getElementById('root')).render(<Fixture />)
`,
  },
})

const server = createServer((req, res) => {
  if (req.url === '/') {
    res.setHeader('content-type', 'text/html; charset=utf-8')
    res.end('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="root" style="width:min(100%,360px);padding:8px"></div><script src="/fixture.js"></script></html>')
    return
  }
  const file = outputFiles.find((output) => output.path.endsWith(req.url?.slice(1)))
  if (!file) {
    res.writeHead(404).end()
    return
  }
  res.setHeader('content-type', req.url.endsWith('.css') ? 'text/css' : 'text/javascript')
  res.end(file.contents)
})

let browser
try {
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  browser = await chromium.launch({ channel: process.env.WARGAME_BROWSER_CHANNEL, headless: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.setDefaultTimeout(10000)
  await page.goto('http://127.0.0.1:' + server.address().port)
  const text = (value) => page.getByText(value, { exact: true })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const rule = (name) => page.getByRole('combobox', { name, exact: true })
  const number = (name, unit) => page.getByRole('textbox', { name: name + '数值（' + unit + '）', exact: true })
  const start = button('开始推演')
  const sent = () => page.evaluate(() => JSON.parse(window.sent))
  await start.click()
  assert.deepEqual(await sent(), {})

  const summary = page.locator('.settlement-setup summary')
  await summary.focus()
  await page.keyboard.press('Enter')
  const scoreMode = rule('获胜分数线')
  await page.keyboard.press('Tab')
  assert.ok(await scoreMode.evaluate((el) => el === document.activeElement))
  await scoreMode.selectOption('custom')
  const score = number('获胜分数线', '分')
  for (const invalid of ['3', '6', '0', '-1', '4.5', '4e0']) {
    await score.fill(invalid)
    assert.equal(await score.getAttribute('aria-invalid'), 'true')
    assert.equal(await start.isEnabled(), false)
  }
  await score.fill('4')
  assert.ok(await start.isEnabled())
  await score.fill('5')
  await rule('整局时限').selectOption('custom')
  const time = number('整局时限', '分钟')
  await time.fill('9007199254740992')
  assert.equal(await start.isEnabled(), false)
  await button('2 小时').click()
  assert.equal(await time.inputValue(), '120')
  await time.fill('65')
  await text('1 小时 5 分钟（65 分钟）').waitFor()
  await rule('过半连续守时').selectOption('custom')
  await number('过半连续守时', '分钟').fill('30')
  await number('过半连续守时', '分钟').press('Enter')
  assert.deepEqual(await sent(), { scoreTarget: 5, timeLimit: 65, holdMinutes: 30 })
  await rule('过半连续守时').selectOption('off')
  await start.click()
  assert.deepEqual(await sent(), { scoreTarget: 5, timeLimit: 65, holdMinutes: 0 })

  await page.setViewportSize({ width: 320, height: 520 })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  assert.ok((await time.boundingBox()).height >= 44)
  assert.ok((await button('2 小时').boundingBox()).height >= 44)
  await button('切换剧本').click()
  assert.equal(await rule('过半连续守时').count(), 0)
  await text('全图 100 分，可设 51–100 分。按当分钟占点结束后的控制分判定。').waitFor()
  await scoreMode.selectOption('custom')
  await score.fill('50')
  assert.equal(await start.isEnabled(), false)
  await score.fill('70')
  await start.click()
  assert.deepEqual(await sent(), {})
  await score.fill('100')
  await start.click()
  assert.deepEqual(await sent(), { scoreTarget: 100 })
  await scoreMode.selectOption('off')
  await start.click()
  assert.deepEqual(await sent(), { scoreTarget: 0 })

  const roomCode = page.getByRole('textbox', { name: '房间码', exact: true })
  const preview = page.getByRole('region', { name: '房间结算规则', exact: true })
  await roomCode.fill('first')
  assert.deepEqual(await page.evaluate(() => window.previewRequests), [])
  await roomCode.fill('first1')
  await text('正在读取房间规则…').waitFor()
  await page.waitForFunction(() => !!window.finishOldPreview)
  await roomCode.fill('legacy')
  await preview.getByText('马恩河房间', { exact: true }).waitFor()
  assert.equal(await preview.locator('input,select,button').count(), 0)
  assert.equal(await preview.getByText('规则已锁定', { exact: true }).count(), 1)
  await preview.getByText('1 小时 5 分钟（65 分钟）', { exact: true }).waitFor()
  await preview.getByText('2 小时（120 分钟）', { exact: true }).waitFor()
  await page.evaluate(() => window.finishOldPreview())
  assert.equal(await preview.getByText('迟到的旧房间', { exact: true }).count(), 0)
  assert.ok(await page.evaluate(() => window.previewAborted.includes('FIRST1')))
  await roomCode.fill('missin')
  await button('重试').waitFor()
  await button('重试').click()
  await preview.getByText('东线房间', { exact: true }).waitFor()
  await preview.getByText('不限时', { exact: true }).waitFor()
  assert.equal(await preview.getByText('过半连续守时', { exact: true }).count(), 0)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  assert.deepEqual(errors, [])
  console.log('Settlement setup passed keyboard, validation, short viewport and read-only room preview checks.')
} finally {
  await browser?.close()
  server.close()
}
