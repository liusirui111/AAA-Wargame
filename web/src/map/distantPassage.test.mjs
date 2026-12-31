import test from 'node:test'
import assert from 'node:assert/strict'
import { distantPassage } from './distantPassage.ts'
const board = (start, via) => ({width:8,height:6,cells:Array.from({length:48},()=>({terrain:'plain'})),
  visible:Array(48).fill(true), units:[start,via].map(at=>({at,kind:'infantry',side:'blue'}))})
test('Distant exit includes the requested friendly cell and accepts landing zero',()=>{
  for(const [start,via,at,path] of [[0,3,4,[1,2,3,4]],[4,1,0,[3,2,1,0]],[0,17,25,[8,17,25]]]){
    const s=board(start,via)
    assert.deepEqual(distantPassage(s,s.units[0],via),{at,count:1,path,command:(via+1)*8192+at})
  }
})
test('Known obstruction, unknown occupant, closed exit and lost friendly',()=>{
  const s=board(0,6)
  const read=()=>distantPassage(s,s.units[0],6)
  const base=read()
  s.units.push({at:3,side:'red'})
  s.visible[3]=false
  assert.deepEqual(read(),base)
  s.visible[3]=true
  assert.ok(!read().path.includes(3))
  s.units.pop()
  s.cells[7].terrain='river'
  assert.equal(read().at,14)
  s.cells[14].terrain='river'
  assert.equal(typeof read(),'string')
  s.units.pop()
  assert.equal(typeof read(),'string')
})