import assert from 'node:assert/strict'
import test from 'node:test'
import { recentReports } from './reportFilter.ts'

const frame = (minute, events) => ({ state: { minute }, events })

test('report filter applies the category before keeping the latest 24 events', () => {
  const combat = Array.from({ length: 26 }, (_, i) => ({ minute: i, category: 'combat', text: String(i) }))
  const recruits = Array.from({ length: 32 }, (_, i) => ({ minute: 30, category: 'recruit', text: String(i) }))
  const frames = [frame(15, combat.slice(0, 16)), frame(25, combat.slice(16)), frame(30, recruits)]
  const filtered = recentReports(frames, 2, 'combat')
  assert.deepEqual(filtered.map(r => r.event), combat.slice(2).reverse())
  assert.deepEqual(recentReports(frames, 2, 'all').map(r => r.event), recruits.slice(-24).reverse())
  assert.deepEqual(recentReports(frames, 2, 'objective'), [])
  assert.deepEqual(filtered.map(r => r.frameIndex), [...Array(10).fill(1), ...Array(14).fill(0)])
})

test('report filter excludes later frames even in the same minute and excludes future timestamps', () => {
  const seen = { minute: 5, text: '已占领', category: 'objective', at: 0 }
  const later = { minute: 5, text: '已失守', category: 'objective', at: 0 }
  const frames = [frame(0, []), frame(5, [seen, { ...later, minute: 10 }]), frame(5, [later])]
  assert.deepEqual(recentReports(frames, 0, 'all'), [])
  assert.deepEqual(recentReports(frames, 2, 'objective').map(r => r.event), [later, seen])
  for (const value of ['all', 'objective']) {
    assert.deepEqual(recentReports(frames, 1, value), [{ event: seen, frameIndex: 1, key: '1-0' }])
  }
})

test('report filter preserves source coordinates and keeps unclassified archives only in all', () => {
  const legacy = { minute: 4, text: '完成征兵', at: 0 }
  const recruit = { ...legacy, category: 'recruit' }
  const unlocated = { minute: 4, category: 'recruit', text: '动员完成' }
  const frames = [frame(4, [legacy, recruit, unlocated])]
  assert.deepEqual(recentReports(frames, 0, 'all').map(r => r.event), [unlocated, recruit, legacy])
  assert.deepEqual(recentReports(frames, 0, 'recruit'), [
    { event: unlocated, frameIndex: 0, key: '0-2' },
    { event: recruit, frameIndex: 0, key: '0-1' },
  ])
  assert.deepEqual(recentReports(frames, 0, 'combat'), [])
})

import { unitReports } from './reportFilter.ts'
test('Only explicit combat IDs match; names, cells and missing IDs are insufficient',()=>{
 const base={minute:5,category:'combat',text:'同名部队',at:0}
 const list=[{...base,unitId:'a',from:0},{...base,unitId:'b'},base,{...base,unitId:'a'},{...base,unitId:'a',category:'objective'}]
 assert.deepEqual(unitReports(list,'a'),[list[0],list[3]])
 assert.deepEqual(unitReports([base],'a'),[])
})
