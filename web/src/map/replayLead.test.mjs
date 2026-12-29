import {test} from 'node:test'
import assert from 'node:assert/strict'
import { leadChanges } from './replayLead.ts'
const frame=(minute,...owners)=>({state:{minute,cells:owners.map((owner,i)=>({owner,objective:true,vp:i===0?2:undefined})),get units(){throw Error('Private read')}}})
test('No lead inferred from entry, opening ties or equalization',()=>{
 assert.deepEqual(leadChanges([frame(8),frame(9,'red'),frame(11,'red','blue','blue'),frame(12,'red')]),[])
})
test('Weighted lead reversal across ties and dropped frames',()=>{
 const changes=leadChanges([frame(0,'red'),frame(4,'red','blue'),frame(5,'red','blue','blue'),frame(77),frame(111,'blue','red'),frame(112,'red')])
 assert.deepEqual(changes.map(c=>[c.before.minute,c.minute,c.side,c.blue,c.red]),[[4,111,'blue',2,1],[111,112,'red',0,2]])
})
test('Multiple swaps in a frame cannot create intermediate leads',()=>{
 const a=frame(10,'red','blue','blue','red','red','red')
 const b=frame(10,'blue','red','red','red','red','red')
 b.state.cells.push({objective:false,vp:40,owner:'blue'})
 assert.deepEqual(leadChanges([a,b]),[])
 assert.equal(leadChanges([a,b,frame(10,'blue')])[0].index,2)
})
