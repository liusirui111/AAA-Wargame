import { test } from 'node:test'
import assert from 'node:assert/strict'
import { blockedMarch } from './blockedMarch.ts'
const unit=(at,path,more={})=>({at,path,side:'blue',id:String(at),...more})
const ids=(units,extra={})=>blockedMarch({minute:1,units,visible:Array(10).fill(true),...extra},'blue').map(u=>u.id)
test('Continuous friendly passage with empty landing zero is clear',()=>{
 assert.deepEqual(ids([unit(3,[2,1,0]),unit(2),unit(1)]),[])
})
test('Only visible enemies block the next cell or landing after allies',()=>{
 const group=[unit(0,[1,2,3]),unit(1),unit(2,null,{side:'red'})]
 assert.deepEqual(ids(group),['0'])
 assert.deepEqual(ids(group,{visible:[true,true,false]}),[])
 assert.deepEqual(ids([unit(1,[2,3]),unit(2,null,{side:'red'})]),['1'])
})

test('Distant occupied destination does not block the current leg',()=>{
 for(const side of ['blue','red']){
  assert.deepEqual(ids([unit(2,[1,0]),unit(0,null,{side})]),[])
  assert.deepEqual(ids([unit(3,[2,1,0]),unit(2),unit(0,null,{side})]),[])
  assert.deepEqual(ids([unit(1,[0]),unit(0,null,{side})]),['1'])
 }
})
test('Under fire only a blocked current leg counts',()=>{
 const moving=unit(2,[1,0],{fighting:true})
 assert.deepEqual(ids([moving,unit(0)]),[])
 assert.deepEqual(ids([moving,unit(1)]),[])
 assert.deepEqual(ids([moving,unit(1),unit(0)]),['2'])
})
test('Past reports, idle time, game end and special orders never qualify',()=>{
 assert.deepEqual(ids([unit(1,[0]),unit(0)],{winner:'draw'}),[])
 for(const c of [{routed:true},{regroupUntil:8},{stance:'withdraw'}])
   assert.deepEqual(ids([unit(1,[0],c),unit(0)]),[])
 assert.deepEqual(ids([unit(2,null)],{minute:900,events:[{at:2,text:'前路受阻'}]}),[])
})

test('Occupied landing remains listed during approach and clears on vacancy',()=>{
 for(let minute=15;minute<=27;minute++){
  const rear=unit(1,[0],{progress:Math.min(1,minute/24)})
  assert.deepEqual(ids([rear,unit(0)],{minute}),['1'])
  assert.deepEqual(ids([rear,unit(2)],{minute:28}),[])
 }
})
