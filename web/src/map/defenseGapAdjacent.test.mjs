import test from 'node:test'
import assert from 'node:assert/strict'
import {defenseGaps,nextGap} from './defenseGaps.ts'
const army={side:'blue',mode:'defend',front:[4,0,12,24],members:['a'],targets:{a:12}}
const state={width:5,height:5,cells:Array.from({length:25},()=>({terrain:'plain'})),visible:Array(25).fill(false),units:[{id:'a',side:'blue',name:'A',at:6,path:[12]},{id:'b',side:'blue',name:'B',at:24},{id:'e',side:'red',at:1}],contacts:[{at:3}]}
const get=(s=state)=>defenseGaps(s,army)
const marked=s=>get(s).filter(g=>g.adjacentEnemy).map(g=>g.at)
test('同级缺口按原序轮巡，零号格邻敌不提前',()=>{
 const visible=state.visible.slice();visible[1]=true
 const s={...state,visible}
 assert.deepEqual(marked(s),[0])
 assert.deepEqual(get(s).map(g=>g.at),[4,0,12,24])
 assert.deepEqual(get(s).map(g=>nextGap(get(s),g.at).at),[0,12,24,4])
 assert.deepEqual(marked(),[])
 assert.deepEqual(marked({...s,visible:undefined}),[])
 assert.deepEqual(marked({...s,winner:'blue'}),[])
 assert.deepEqual(marked({...s,units:s.units.slice(0,2)}),[])
})
test('同格不算邻敌，待援与代守仍保留原分类',()=>{
 const visible=Array(25).fill(true)
 const s={...state,visible,units:[...state.units.slice(0,2),...[4,11,23].map(at=>({side:'red',at}))]}
 assert.deepEqual(marked(s),[12,24])
 assert.deepEqual(get(s).map(g=>g.kind),get().map(g=>g.kind))
})
