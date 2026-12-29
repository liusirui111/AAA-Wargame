import test from 'node:test'
import assert from 'node:assert/strict'
import { batchRows, routeKey } from './batchStops.ts'
const unit={id:'a',side:'blue',path:[0],at:2}
const rows=(extra={},state={})=>batchRows({minute:5,...state},'blue',[{...unit,...extra}])
test('Only free marching friendly units qualify',()=>{
 assert.deepEqual(rows({side:'red'}),[])
 assert.equal(rows({fighting:true})[0].reason,'交战中')
 assert.equal(rows({waypoints:[1,2,3,4,5]})[0].reason,'')
 for(const change of [{path:[]},{path:null},{stance:'withdraw'},{routed:true},{regroupUntil:6},{waypoints:[1,2,3,4,5,6]}])
   assert.ok(rows(change)[0].reason)
 assert.ok(rows({}, {armies:[{side:'blue',members:['a']}]})[0].reason)
})
test('Progress preserves preview but orders and position invalidate it',()=>{
 assert.equal(routeKey(rows()),routeKey(rows({progress:0.95})))
 for(const change of [{at:1},{path:[4,0]},{waypoints:[3]},{routed:true}])
   assert.notEqual(routeKey(rows()),routeKey(rows(change)))
})
