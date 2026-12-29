import assert from 'node:assert/strict'
import test from 'node:test'
import { armySnapshot, writesLine } from './armySnapshot.ts'
import { Camera } from './camera.ts'
import { gestures } from './gestures.ts'

test('Snapshot preserves current offensive and queue order, canonicalizes rosters and owns arrays', () => {
  const a = {mode:'attack',front:[9],offensive:[0,1],members:['b','a'],manual:['b','a'],paused:true,queue:[{mode:'defend',line:[2,3]}]}
  const saved=armySnapshot(a)
  a.members.reverse()
  a.manual.reverse()
  assert.deepEqual(armySnapshot(a),saved)
  a.offensive.reverse()
  a.queue[0].line.reverse()
  assert.deepEqual(saved.line,[0,1])
  assert.deepEqual(saved.queue[0].line,[2,3])
  assert.deepEqual(armySnapshot({mode:'idle',members:['a'],paused:false}),{mode:'idle',members:['a'],manual:[],paused:false,line:[],queue:[]})
  assert.deepEqual(['attack','defend','queue-attack','queue-defend','edit-front','pause'].map(writesLine),[true,true,true,true,false,false])
})

test('Obsolete drag, quick append, and right-click never fall through to another order',()=>{
  const camera=new Camera()
  camera.resize(1080,650,21,14)
  const canvas=Object.assign(new EventTarget(),{ownerDocument:{defaultView:new EventTarget(),querySelector:()=>null},style:{},setPointerCapture(){},getBoundingClientRect:()=>({left:0,top:0})})
  const calls=[]
  const orders={drawing:null,lineToken:{},appendToken:{},quickStage:'attack',onDraw:(path,append)=>calls.push(append?'append':'draw'),staleLine:()=>calls.push('stale'),cancel:()=>{orders.drawing=null}}
  const release=gestures(canvas,camera,()=>{},()=>calls.push('click'),()=>{},{orders:()=>orders,friendlyAt:()=>undefined,preview:()=>{}})
  function emit(type,button,shiftKey){
    const p=camera.cell(150)
    canvas.dispatchEvent(Object.assign(new Event(type),{pointerId:1,pointerType:'mouse',clientX:p.x,clientY:p.y,button,shiftKey}))
  }
  for(const [drawing,button,shift] of [['defend',0,false],[null,0,true],[null,2,false],[null,2,true]]){
    Object.assign(orders,{drawing,quickStage:'attack'})
    emit('pointerdown',button,shift)
    orders.lineToken={}
    orders.appendToken={}
    orders.quickStage=undefined
    emit('pointerup',button,shift)
  }
  assert.deepEqual(calls,['stale','stale','stale','stale'])
  orders.quickStage='attack'
  emit('pointerdown',0,true);emit('pointerup',0,false)
  emit('pointerdown',2,false);emit('pointerup',2,false)
  assert.deepEqual(calls.slice(4),['append','click'])
  for (const [button,shift] of [[0,true],[2,true],[2,false]]) {
    emit('pointerdown',button,shift)
    orders.lineToken={}
    emit('pointerup',button,false)
  }
  assert.deepEqual(calls.slice(6),['append','click','stale'])
  release()
})
