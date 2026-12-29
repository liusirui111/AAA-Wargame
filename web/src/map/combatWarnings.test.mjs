import assert from 'node:assert/strict'
import test from 'node:test'
import { combatWarnings } from './combatWarnings.ts'

const pins = [0,1,2,3].map(at => ({ at, kind: at === 3 ? 'barrage' : 'active' }))
const state = () => ({
  visible: [true,true,true,true],
  units: [80,20,60,99,100].map((disruption,id) => ({id,disruption,side:id===4?'red':'blue'})),
  battles: [0,0,1,3,2].map((at,unitId)=>({at,unitId})),
})
test('同格最低组织度随恢复降级，彼此独立，排除历史炮击与敌方',()=>{
  const s=state()
  for (const n of [0,20,21,40,41,100]) {
    s.units[0].disruption=100-n
    const result=combatWarnings(s,'blue',pins)
    assert.equal(result.get(0),n<=40?n:undefined)
    assert.equal(result.get(1),40)
    assert.equal(result.has(2),false)
    assert.equal(result.has(3),false)
  }
  s.battles.shift()
  assert.equal(combatWarnings(s,'blue',pins).has(0),false)
})
test('失去视野、无实时记录、没有气泡和战斗结束均不留警示',()=>{
  const s=state()
  for(const patch of [{visible:[]},{battles:undefined},{units:[]},{winner:'red'}]){
    assert.equal(combatWarnings({...s,...patch},'blue',pins).size,0)
  }
  assert.equal(combatWarnings(s,'blue',[]).size,0)
})
