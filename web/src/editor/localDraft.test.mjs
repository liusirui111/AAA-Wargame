import {test} from 'node:test'
import assert from 'node:assert/strict'
import {blankMap,checkDraft,checkMap} from './model.ts'
import {readDrafts,saveDraft,newSlot} from './localDraft.ts'
test('Incomplete maps stay editable, game state stripped',()=>{
 const map=blankMap('test',8,6)
 assert.ok(checkMap(map).message)
 assert.deepEqual(checkDraft({...map,events:['private'],secret:true}).scenario,map)
 for(const patch of [{width:97},{cells:[]},{units:[{id:'a'}]},{name:''}])assert.ok(checkDraft({...map,...patch}).message)
})
test('Broken slots isolated, playable key rejected',()=>{
 const rows=new Map()
 const storage={get length(){return rows.size},key:i=>[...rows.keys()][i],getItem:k=>rows.get(k),setItem:(k,v)=>rows.set(k,v)}
 const map=blankMap('test',8,6)
 rows.set(newSlot(),'{')
 rows.set(newSlot(),JSON.stringify({saved:123,scenario:{...map,height:99}}))
 saveDraft(storage,newSlot(),map)
 assert.throws(()=>saveDraft(storage,'front1914.draft',map))
 const {drafts,damaged}=readDrafts(storage)
 assert.equal(damaged,2)
 assert.equal(drafts.length,1)
 assert.deepEqual(drafts[0].scenario,map)
})
