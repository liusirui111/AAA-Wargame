import test from 'node:test'
import assert from 'node:assert/strict'
import { stageOrder } from './stageOrder.ts'
const army=()=>({id:4,mode:'attack',front:[3],offensive:[0,1],queue:[{mode:'defend',line:[1,2],extra:4},{mode:'attack',line:[2,0]}]})
for(const action of ['next-stage','undo-stage']){
 test(action+' copies the current offensive and each stage in order',()=>{
  const a=army()
  const cmd=stageOrder(a,action)
  a.offensive.reverse()
  a.queue[0].line.reverse()
  a.queue.reverse()
  assert.deepEqual(cmd,{type:'army',armyId:4,action,expectedPlan:{mode:'attack',line:[0,1],queue:[{mode:'defend',line:[1,2]},{mode:'attack',line:[2,0]}]}})
 })
 test(action+' selects the front for defense and skips absent stages',()=>{
  assert.deepEqual(stageOrder({...army(),mode:'defend'},action).expectedPlan.line,[3])
  for(const patch of [{mode:'idle'},{offensive:[]},{queue:[]},{queue:undefined}])
   assert.equal(stageOrder({...army(),...patch},action),null)
 })
}
