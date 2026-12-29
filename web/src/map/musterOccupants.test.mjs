import {test} from 'node:test'
import assert from 'node:assert/strict'
import {musterOccupants} from './musterOccupants.ts'
const state=()=>({minute:190,width:3,height:3,musters:[{side:'blue',at:4,until:45,readyAt:180}],
 cells:Array.from({length:9},(_,at)=>at===4?{terrain:'town',objective:true,owner:'blue'}:{terrain:'plain'}),
 units:Array.from({length:9},(_,at)=>({id:String(at),at,side:'blue'}))})
const ids=s=>musterOccupants(s,'blue',4).map(u=>u.at).sort()
test('Current tile and six adjacent hexes only, no terrain or foreign objective leakage',()=>{
 const s=state()
 assert.deepEqual(ids(s),[1,2,3,4,5,7,8])
 s.cells[1].sea=true
 s.cells[2].terrain='river'
 s.cells[3]={objective:true,owner:'red'}
 s.cells[5]={objective:true}
 s.cells[7]={objective:true,owner:'blue',terrain:'bridge'}
 s.units[7].path=[0]
 s.units[8].side='red'
 assert.deepEqual(ids(s),[4,7])
})
test('Only completed batches still owned and pending',()=>{
 const s=state()
 for(const change of [{minute:44},{winner:'draw'},{units:[]},{musters:[]}])assert.deepEqual(ids({...s,...change}),[])
 s.minute=45
 assert.ok(ids(s).length)
 s.cells[4].owner='red'
 assert.deepEqual(ids(s),[])
})
test('Zero and negative neighbor sentinels do not wrap across rows',()=>{
 const s=state()
 s.cells[0]=s.cells[4]
 s.musters[0].at=0
 assert.deepEqual(musterOccupants(s,'blue',0).map(u=>u.at),[0,1,3])
 s.musters[0].until=0
 assert.deepEqual(musterOccupants(s,'blue',0),[])
})
