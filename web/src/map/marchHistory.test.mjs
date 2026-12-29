import test from 'node:test'
import assert from 'node:assert/strict'
import { recentMarchStop } from './marchHistory.ts'

const event = { category: 'march-stop', unitId: 'blue-1', at: 0, minute: 1079, text: '一团前路受阻，停止行军。' }
const read = (events, minute = 1080) => recentMarchStop({ events, minute }, 'blue-1')

test('停军历史按编号筛选，同名同地不串报，旧档不推断', () => {
  const others = [
    { ...event, unitId: 'blue-2' },
    { ...event, unitId: 'red-1' },
    { ...event, category: 'combat' },
    { ...event, unitId: undefined },
    { ...event, category: undefined },
    { minute: 1079, text: event.text, at: 0 },
  ]
  assert.equal(read(null), undefined)
  assert.equal(read(others), undefined)
  assert.equal(read([event, ...others]), event)
})

test('停军历史限最近一小时，跨日保留，不展示未来事件', () => {
  assert.equal(read([event], 1078), undefined)
  assert.equal(read([event], 1079), event)
  assert.equal(read([event], 1139), event)
  assert.equal(read([event], 1140), undefined)
  assert.equal(read([{ ...event, minute: 0 }], 0).minute, 0)
})

test('同分钟取最后一条，保留取消站数原文，不消费战报', () => {
  const latest = { ...event, text: '一团下一站受阻，已停止行军。已取消后续3站。' }
  const events = Object.freeze([event, latest, { ...event, minute: 1081 }])
  assert.equal(read(events), latest)
  assert.equal(read(events), latest)
})
