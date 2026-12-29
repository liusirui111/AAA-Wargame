import test from 'node:test'
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { gestures } from './gestures.ts'

function harness(){
  const host = new EventTarget()
  const canvas = Object.assign(new EventTarget(), {
    ownerDocument: { defaultView: host, querySelector: () => null }, style: {},
    setPointerCapture(){}, getBoundingClientRect: () => ({left:0,top:0}),
  })
  const dispatch = (target, type, extra={}) => target.dispatchEvent(Object.assign(new Event(type,{cancelable:true}), extra))
  const pointer = type => dispatch(canvas,type,{pointerId:1,button:0,clientX:5,clientY:5})
  const key = key => dispatch(host,'keydown',{key})
  const log = [], sent = []
  const orders = {drawing:'defend', cancel(){orders.drawing=null},onDraw:(_,append)=>sent.push(append)}
  const dispose = gestures(canvas,{width:20,height:20,stopZoom(){},hit:()=>1},()=>{},()=>{},()=>{},{
    orders:()=>orders,preview:(_,line,mode,append)=>log.push([line.length,append]),
  })
  pointer('pointerdown')
  return {host,canvas,dispatch,key,pointer,log,sent,dispose}
}

test('静止按键立即预览，按键重复和松开均不改变本次追加',()=>{
  const h=harness()
  h.key('Shift')
  h.key('Shift')
  h.dispatch(h.host,'keyup',{key:'Shift'})
  assert.deepEqual(h.log,[[1,false],[1,true]])
  h.pointer('pointerup')
  h.pointer('pointerdown')
  h.pointer('pointerup')
  assert.deepEqual(h.sent,[true,false])
  h.dispose()
})
for(const event of ['blur','Escape','pointercancel','lostpointercapture','contextmenu','dispose']){
  test('中断后按键与松手不再发令 '+event,()=>{
    const h=harness()
    h.key('Shift')
    if(event==='blur')h.dispatch(h.host,event)
    else if(event==='Escape')h.key(event)
    else if(event==='dispose')h.dispose()
    else h.pointer(event)
    const count=h.log.length
    h.key('Shift')
    h.pointer('pointerup')
    assert.equal(h.log.length,count)
    assert.deepEqual(h.sent,[])
    h.dispose()
    for(const type of ['keydown','blur'])assert.equal(getEventListeners(h.host,type).length,0)
    assert.equal(getEventListeners(h.canvas,'pointerup').length,0)
  })
}
