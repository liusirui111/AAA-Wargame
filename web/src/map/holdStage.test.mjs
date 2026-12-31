import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

// 用实际阶段栏生成按钮树，仅拦截向集团军控制器发出的命令。
const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('../OperationsBar.tsx', import.meta.url))],
  format: 'esm', bundle: true, write: false, jsx: 'automatic',
  loader: { '.css': 'empty' }, define: { 'process.env.NODE_ENV': '"production"' },
})
const { OperationsBar } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))

function panel(army = {}, changes = {}, winner = '') {
  const orders = []
  const active = { id: 1, mode: 'attack', offensive: [0, 1], queue: [], ...army }
  const f = {
    active, landRules: true, queued: active.queue.length, disbandKey: a => a.id,
    issue: (...args) => orders.push(args), line: (...args) => orders.push(args), ...changes,
  }
  const state = { width: 3, cells: [{}, {}, {}], minute: 1, winner }
  const buttons = {}
  function visit(node) {
    if (Array.isArray(node)) return node.forEach(visit)
    if (!node?.props) return
    if (node.type === 'button') buttons[node.props.className] = node
    visit(node.props.children)
  }
  visit(OperationsBar({ f, state }))
  return { orders, hold: buttons['hold-stage'], attack: buttons['push-stage'] }
}

test('Hold after attack copies the entire attack line including cell zero', () => {
  const offensive = Object.freeze([0, 1])
  const { hold, orders } = panel({ offensive })
  assert.equal(orders.length, 0)
  hold.props.onClick()
  assert.deepEqual(orders, [['queue-defend', { line: [0, 1] }]])
  assert.notEqual(orders[0][1].line, offensive)
})

test('Only the last attack is held, without resuming a paused plan', () => {
  const queue = [{ mode: 'defend', line: [1] }, { mode: 'attack', line: [2] }]
  const { hold, orders } = panel({ mode: 'defend', front: [0], queue, paused: true })
  assert.match(hold.props.title, /第3阶段.*恢复/)
  hold.props.onClick()
  assert.deepEqual(orders, [['queue-defend', { line: [2] }]])
  assert.equal(panel({ queue: queue.slice(0, 1) }).hold, undefined)
  assert.equal(panel({ queue: [...queue, queue[1]] }).hold, undefined)
})

test('Hold follows army, plan, input mode and match state', () => {
  assert.notEqual(panel().hold.key, panel({ id: 2 }).hold.key)
  assert.notEqual(panel().hold.key, panel({ offensive: [2] }).hold.key)
  for (const changes of [{ busy: true }, { box: true }]) assert.ok(panel({}, changes).hold.props.disabled)
  assert.equal(panel({ mode: 'idle' }).hold, undefined)
  assert.equal(panel({}, { landRules: false }).hold, undefined)
  assert.equal(panel({}, {}, 'red').hold, undefined)
  const { attack, orders } = panel()
  attack.props.onClick()
  assert.deepEqual(orders, [['attack', true]])
})
