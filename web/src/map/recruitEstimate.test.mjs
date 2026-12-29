import assert from 'node:assert/strict'
import test from 'node:test'
import { recruitEstimates } from './recruitEstimate.ts'
import { neighbors } from './geometry.ts'
import { marchMinutes } from '../march.ts'

const branches = [
  { kind: 'infantry', level: 1, minutes: 45 },
  { kind: 'cavalry', level: 2, minutes: 60 },
  { kind: 'artillery', level: 3, minutes: 90 },
]
const available = () => ({ level: 3, canRecruit: true })
const town = { terrain: 'town', objective: true, owner: 'blue' }
const water = { terrain: 'river' }
const open = { terrain: 'plain' }
const road = { terrain: 'plain', road: true }
const map = (cells,width = cells.length) => ({ cells, width, height: cells.length / width })
const compare = (board,target,status = available,kinds = branches) =>
  recruitEstimates(board,'blue',target,kinds,status)

test('Same city at zero needs training only; pending, locked and foreign towns are excluded', () => {
  const board = map([town, town, { ...town, owner: 'red' }, { ...town, objective: false }, open])
  const checked = []
  const result = compare(board,0,(at,own)=>{
    checked.push([at,own])
    return {level:1,canRecruit:at===0}
  })
  assert.deepEqual(checked,[[0,true],[1,true]])
  assert.deepEqual(result,{reason:null,unreachable:[],estimates:[
    {at:0,kind:'infantry',training:45,march:0,total:45},
  ]})
  assert.equal(compare(board,0,()=>({level:2,canRecruit:false})).reason,'no-recruits')
  assert.equal(compare(board,0,()=>({level:2,canRecruit:true}),[branches[2]]).reason,'no-recruits')
})

test('Terrain uses destination costs, continuous roads and the supplied training minutes', () => {
  const board = map([{ ...town, road:true },{ terrain:'forest',road:true },{ terrain:'trench' },{ terrain:'hill' }])
  const options = compare(board,3).estimates
  assert.deepEqual(options.map(e=>[e.kind,e.training,e.march,e.total]),[
    ['cavalry',60,9+28+35,132],['infantry',45,16+36+48,145],['artillery',90,12+60+75,237],
  ])
  const custom = compare(board,1,available,[{kind:'infantry',level:1,minutes:6}])
  assert.equal(custom.estimates[0].total,22)
})

test('A longer road can beat the shortest hex route and training can change the winner', () => {
  const board = map([{...town,road:true},{terrain:'hill'},road,road,road,water],3)
  assert.deepEqual(compare(board,2).estimates.map(e=>[e.kind,e.march]),[
    ['cavalry',27],['infantry',48],['artillery',36],
  ])
  assert.equal(compare(board,3).estimates[0].kind,'infantry')
})

test('Invalid target, water target, isolated city, bridge and mixed connectivity remain distinct', () => {
  const board = map([town,water,town,{terrain:'bridge'},open,{terrain:'plain',sea:true}])
  for (const at of [null,-1,0.5,6]) assert.equal(compare(board,at).reason,'invalid-target')
  for (const at of [1,5]) assert.equal(compare(board,at).reason,'water-target')
  assert.deepEqual(compare(map([town,water,open]),2),{reason:'unreachable',unreachable:[0],estimates:[]})
  const result = compare(board,4)
  assert.equal(result.reason,null)
  assert.deepEqual(result.unreachable,[0])
  assert.deepEqual(result.estimates.map(e=>[e.at,e.kind,e.march]),[[2,'cavalry',28],[2,'infantry',48],[2,'artillery',60]])
  assert.equal(compare(board,3).estimates[0].march,24)
})

test('Only public terrain is read; input stays immutable and ties break by cell', () => {
  const cells = Object.freeze([town,open,town].map(c=>Object.freeze({...c})))
  const board = Object.freeze({
    ...map(cells),
    get units(){throw Error('Unit data accessed')},
    get contacts(){throw Error('Contact memory accessed')},
    get visible(){throw Error('Fog accessed')},
    get musters(){throw Error('Training records accessed')},
    get battles(){throw Error('Battle intelligence accessed')},
    get armies(){throw Error('Army plans accessed')},
  })
  const result = compare(board,1)
  assert.deepEqual(result.estimates.map(e=>e.at),[0,2,0,2,0,2])
  assert.deepEqual(compare(board,1),result)
})

// 用逐轮正向松弛独立校验反向分桶搜索，覆盖奇偶行、断路、跨桥与目标为丘陵。
function forward({cells,width,height},origin,target,kind) {
  const times = cells.map(()=>Infinity)
  times[origin]=0
  for(let pass=1;pass<cells.length;pass++){
    let changed=false
    for(let at=0;at<cells.length;at++){
      if(!Number.isFinite(times[at]))continue
      for(const next of neighbors(at,width,height)){
        const cell=cells[next]
        if(!cell||cell.sea||cell.terrain==='river')continue
        const value=times[at]+marchMinutes(kind,cell,cells[at])
        if(value<times[next]){times[next]=value;changed=true}
      }
    }
    if(!changed)break
  }
  return times[target]
}
test('Forward cost oracle agrees on mixed maps for both hex row parities and all branches', () => {
  let seed=1914
  function draw(n){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%n}
  const terrain=['plain','bridge','river','river','trench','hill','forest']
  for(let trial=0;trial<24;trial++){
    const cells=Array.from({length:48},()=>({terrain:terrain[draw(terrain.length)],road:draw(3)===0}))
    const origins=[0,7,19,34,47]
    for(const at of origins)cells[at]={...town,road:draw(2)===0}
    const target=trial%2?28:18
    cells[target]={terrain:trial%3?'hill':'plain'}
    const board=map(cells,8)
    const result=compare(board,target)
    for(const at of origins)for(const {kind} of branches){
      const expected=forward(board,at,target,kind)
      const actual=result.estimates.find(e=>e.at===at&&e.kind===kind)
      if(Number.isFinite(expected))assert.equal(actual?.march,expected)
      else {assert.equal(actual,undefined);assert.ok(result.unreachable.includes(at))}
    }
  }
})
