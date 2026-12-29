import assert from 'node:assert/strict'
import {test} from 'node:test'
import {roomScope,seatBlock,readSeats,rememberSeat,forgetSeat,parseTicket,keepUnknownSession} from './roomTickets.ts'

function memory() {
  const rows=new Map()
  return {get length(){return rows.size},key:i=>[...rows.keys()][i],getItem:k=>rows.get(k)??null,
    setItem:(k,v)=>rows.set(k,v),removeItem:k=>rows.delete(k)}
}
const page='http://127.0.0.1:31001/'
const a='a'.repeat(64),b='b'.repeat(64)
const solo={type:'resume',token:crypto.randomUUID(),code:'ABC234',localGame:true}
const online={...solo,localGame:false}
test('Replacing a legacy room or mode resets the active button without exposing credentials',()=>{
  const store=memory()
  const key=ticket=>{
    store.setItem('front1914.last',JSON.stringify(ticket))
    return readSeats(store)[0].storageKey
  }
  const original=key(solo)
  assert.ok(!original.includes(solo.token))
  assert.notEqual(original,key({...solo,code:'XYZ567'}))
  assert.notEqual(original,key(online))
})
test('Old solo and legacy online tickets remain available without forwarding unknown credentials',()=>{
  const store=memory()
  store.setItem('front1914.last',JSON.stringify(online))
  assert.ok(seatBlock(readSeats(store)[0].ticket,page,true,a))
  assert.ok(seatBlock(online,page,false))
  const t={...solo,scope:roomScope(page,true,b,true)}
  rememberSeat(store,t,'seat')
  assert.equal(readSeats(store).length,2)
  forgetSeat(store,t)
  assert.ok(store.getItem('front1914.last'))
  store.setItem('front1914.last',JSON.stringify(solo))
  assert.equal(seatBlock(solo,page,true,a),'')
  rememberSeat(store,t,'seat')
  assert.equal(store.getItem('front1914.last'),null)
  assert.equal(readSeats(store).length,1)
})
test('Remote identity, website path, local game and individual seats have distinct keys',()=>{
  const store=memory()
  const t={...online,scope:roomScope(page,true,a,false)}
  assert.ok(seatBlock(t,page,true,b))
  assert.ok(seatBlock(t,page,true))
  assert.equal(seatBlock(t,page,true,a),'')
  const t2={...online,scope:roomScope(page,true,b,false)}
  const t3={...solo,scope:roomScope(page,true,a,true)}
  const t4={...online,scope:roomScope(page,false,undefined,false)}
  assert.ok(seatBlock(t4,page+'other/',false))
  for(const item of [t,t2,t3,t4])rememberSeat(store,item,'same-seat')
  rememberSeat(store,{...t,token:crypto.randomUUID()},'other-seat')
  assert.equal(readSeats(store).length,5)
  forgetSeat(store,t)
  assert.equal(readSeats(store).length,4)
  assert.equal(readSeats(store).filter(r=>r.ticket.scope===t.scope).length,1)
})
test('Malformed records do not overwrite drafts or other seats',()=>{
  const store=memory()
  store.setItem('front1914.last','{')
  store.setItem('front1914.seat.broken','null')
  store.setItem('front1914.draft','draft')
  assert.equal(parseTicket('{'),null)
  assert.equal(readSeats(store).length,0)
  rememberSeat(store,{...solo,scope:'desktop:local'},'seat')
  assert.equal(readSeats(store).length,1)
  assert.equal(store.getItem('front1914.draft'),'draft')
  assert.equal(store.getItem('front1914.last'),'{')
})
test('Old tab-only online seats stay blocked and survive a different last room without duplication',()=>{
  const store=memory()
  store.setItem('front1914.last',JSON.stringify(solo))
  keepUnknownSession(store,online)
  keepUnknownSession(store,online)
  const records=readSeats(store)
  assert.equal(records.length,2)
  assert.ok(seatBlock(records.find(row=>!row.ticket.localGame).ticket,page,true,a))
  assert.ok(store.getItem('front1914.last'))
  for(let i=0;i<store.length;i++)assert.ok(!store.key(i).includes(online.token))
})
