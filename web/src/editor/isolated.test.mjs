import assert from 'node:assert/strict'
import test from 'node:test'
import { begin, blankMap, change, checkMap, paint, readiness, setVictoryTarget } from './model.ts'

function edit(s, at, brush) {
  const result = paint(s,at,brush)
  assert.ok('scenario' in result)
  return result.scenario
}
const objective = {type:'objective',owner:''}
const bridge = {type:'terrain',terrain:'bridge'}
const deploy = side => ({type:'unit',side,kind:'infantry'})
function valley() {
  let s=blankMap('河谷',8,9)
  for(const row of [1,4,7]) {
    for(let x=0;x<8;x++) s=edit(s,row*8+x,{type:'terrain',terrain:'river',sea:row===7})
  }
  s=edit(s,24,deploy('blue'))
  s=edit(s,25,deploy('red'))
  s=edit(s,0,objective)
  return edit(s,48,objective)
}

test('Isolated cell zero, next objective and empty island follow the original connectivity rule', () => {
  let s=valley()
  const message='1 列 1 行与首支部队不通，请架桥'
  assert.equal(readiness(s).isolatedAt,0)
  assert.equal(readiness(s).problem,message)
  assert.deepEqual(checkMap(s),{message})
  s=edit(s,10,bridge)
  assert.equal(readiness(s).isolatedAt,48)
  assert.equal(checkMap(s).message,'1 列 7 行与首支部队不通，请架桥')
  s=edit(s,33,bridge)
  assert.equal(readiness(s).isolatedAt,undefined)
  assert.equal(readiness(s).problem,'')
  const saved=checkMap(s).scenario
  assert.ok(saved)
  assert.equal('isolatedAt' in saved,false)
  assert.deepEqual(checkMap(JSON.parse(JSON.stringify(saved))).scenario,saved)
  const occupied=edit(s,71,deploy('red'))
  assert.equal(readiness(occupied).isolatedAt,71)
  assert.equal(readiness(edit(occupied,63,bridge)).isolatedAt,undefined)
})

test('Original unit-first priority, fixes and undo/redo always resolve from the present map', () => {
  let h=begin(edit(valley(),49,deploy('red')))
  assert.equal(readiness(h.present).isolatedAt,49)
  h=change(h,edit(h.present,33,bridge))
  assert.equal(readiness(h.present).isolatedAt,0)
  h=change(h,'undo')
  assert.equal(readiness(h.present).isolatedAt,49)
  h=change(h,'redo')
  assert.equal(readiness(h.present).isolatedAt,0)
  h=change(h,edit(h.present,15,bridge))
  assert.ok(checkMap(h.present).scenario)
})

test('Missing setup and victory validation errors do not expose a map location', () => {
  const missing=edit(valley(),25,{type:'removeUnit'})
  assert.match(readiness(missing).problem,/还需/)
  assert.equal(readiness(missing).isolatedAt,undefined)
  const connected=edit(edit(valley(),15,bridge),39,bridge)
  const invalid=setVictoryTarget(connected,5).scenario
  assert.match(readiness(invalid).problem,/胜利目标/)
  assert.equal(readiness(invalid).isolatedAt,undefined)
})
