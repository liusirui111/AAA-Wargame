import assert from 'node:assert/strict'
import test from 'node:test'
import { firstDistress } from './replayDistress.ts'

const unit = (id, changes = {}) => ({ id, side: 'blue', name: id, at: 8, supply: 0, ...changes })
const frame = (minute, ...units) => ({ state: { minute, units } })
const none = { routed: null, cutOff: null }
const both = { routed: true, cutOff: true }

test('First frame, new arrivals and IDs missing in the prior frame have no inferred onset', () => {
  const frames = [
    frame(40, unit('a', both), unit('b')),
    frame(45, unit('a', both), unit('c', both)),
    frame(50, unit('b', both), unit('c', both)),
  ]
  assert.deepEqual(firstDistress([], -1, 'blue'), none)
  for (const index of [0, 1, 2]) assert.deepEqual(firstDistress(frames, index, 'blue'), none)
})

test('Retained frames after thinning use the observed minute, current name and cell zero', () => {
  const frames = [frame(1, unit('a')), frame(87, unit('a', { ...both, at: 0, name: '先锋' }))]
  const saved = structuredClone(frames)
  const hit = { frameIndex: 1, at: 0, minute: 87, name: '先锋' }
  assert.deepEqual(firstDistress(frames, 1, 'blue'), { routed: hit, cutOff: hit })
  assert.deepEqual(frames, saved)
})

test('Duplicate snapshots, recovery and relapse preserve the first observed transition per flag', () => {
  const loss = frame(5, unit('a', { cutOff: true, supply: 100 }))
  const frames = [frame(0, unit('a', { routed: true })), loss, loss, frame(10, unit('a')), frame(15, unit('a', both))]
  const cutOff = { frameIndex: 1, at: 8, minute: 5, name: 'a' }
  assert.deepEqual(firstDistress(frames, 3, 'blue'), { routed: null, cutOff })
  assert.deepEqual(firstDistress(frames, 4, 'blue'), {
    routed: { frameIndex: 4, at: 8, minute: 15, name: 'a' }, cutOff,
  })
})

test('Simultaneous transitions use current friendly order independently for each flag', () => {
  const red = (id, flags) => unit(id, { side: 'red', ...flags })
  const frames = [
    frame(0, red('a'), red('b'), red('c'), unit('d')),
    frame(2, red('c', { cutOff: true }), red('b', both), red('a', both), red('d', both)),
  ]
  assert.deepEqual(firstDistress(frames, 1, 'red'), {
    routed: { frameIndex: 1, at: 8, minute: 2, name: 'b' },
    cutOff: { frameIndex: 1, at: 8, minute: 2, name: 'c' },
  })
})

test('No future frame or enemy flag is read and empty supply alone is not isolation', () => {
  const enemy = { side: 'red', id: 'e', get routed() { assert.fail('Enemy flag read') }, get cutOff() { assert.fail('Enemy flag read') } }
  const frames = [frame(0, enemy, unit('a')), frame(5, enemy, unit('a'))]
  Object.defineProperty(frames, 2, { get() { assert.fail('Future frame read') } })
  assert.deepEqual(firstDistress(frames, 1, 'blue'), none)
})
