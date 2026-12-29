import {test} from 'node:test'
import assert from 'node:assert/strict'
import {lossInterval} from './replayLoss.ts'
const s=(minute,hp,casualtiesSince,units=0)=>({minute,casualtiesSince,casualties:{get red(){throw Error('Enemy read')},blue:{hp,units}}})
const calc=(a,b)=>lossInterval(a,b,'blue')
test('Elapsed time is measured between retained frames',()=>{
 assert.deepEqual(calc(s(40,11,5),s(65,24,5,1)),{hp:13,units:1,elapsed:25,rate:.52})
 assert.equal(calc(s(20,0),s(25,0,0)).rate,0)
})
test('No baseline, resets, invalid clocks and incomplete totals never yield rates',()=>{
 const a=s(40,15,5,2)
 for(const b of [s(40,16,5,2),s(20,17,5,2),s(45,16,6,2),s(45,16,undefined,2),s(45,14,5,2),s(45,16,5,1),s(45,NaN,5,2),{minute:45}])
   assert.equal(calc(a,b),null)
 assert.equal(calc(s(40,5,41),s(45,6,41)),null)
 assert.equal(calc(undefined,a),null)
 assert.equal(calc({minute:5},a),null)
})
