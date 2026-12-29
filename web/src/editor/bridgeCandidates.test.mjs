import test from 'node:test'
import assert from 'node:assert/strict'
import { bridgeCandidates, bridgeOptions } from './bridgeCandidates.ts'
import { blankMap, paint, readiness, checkMap } from './model.ts'

const bridge = { type:'terrain', terrain:'bridge' }
const objective = { type:'objective', owner:'' }
const deploy = side => ({ type:'unit', side, kind:'infantry' })
const river = { type:'terrain', terrain:'river' }

function edit(s,at,brush) {
  const result = paint(s,at,brush)
  assert.ok(result.scenario,result.message)
  return result.scenario
}

function banks(rows=[2]) {
  let s = blankMap('两岸',8,8)
  s = edit(s,32,deploy('blue'))
  s = edit(s,33,deploy('red'))
  s = edit(s,0,objective)
  for (const row of rows) for (let x=0;x<8;x++) s=edit(s,row*8+x,river)
  return s
}

// 格 11、19 都能接通两支部队，只有格 19 还连到格 26。
function threeIslands() {
  let s=blankMap('三岛',8,6)
  s.cells.forEach((cell,at)=>{ if (![10,20,26].includes(at)) cell.terrain='river' })
  s=edit(s,10,deploy('blue'))
  return edit(s,20,deploy('red'))
}

test('All required points outrank a lower index with equal path length', () => {
  const original=edit(threeIslands(),26,objective)
  const target=readiness(original).isolatedAt
  assert.equal(target,20)
  assert.deepEqual(bridgeOptions(original,target),[{at:19,connectsAll:true},{at:11,connectsAll:false}])
  assert.deepEqual(bridgeCandidates(original,target),[19,11])
  assert.equal(readiness(edit(original,11,bridge)).isolatedAt,26)
  assert.ok(checkMap(edit(original,19,bridge)).scenario)
  assert.deepEqual(bridgeOptions(edit(original,19,{...river,sea:true}),target),[{at:11,connectsAll:false}])
})

test('Required regions include units, ignore empty islands and do not count a garrison twice', () => {
  const empty=edit(threeIslands(),10,objective)
  assert.deepEqual(bridgeOptions(empty,20),[{at:11,connectsAll:true},{at:19,connectsAll:true}])
  const occupied=edit(empty,26,deploy('blue'))
  assert.deepEqual(bridgeOptions(occupied,20),[{at:19,connectsAll:true},{at:11,connectsAll:false}])
  const garrison=edit(occupied,26,objective)
  assert.deepEqual(bridgeOptions(garrison,20),bridgeOptions(occupied,20))
  const far=edit(edit(garrison,47,{type:'terrain',terrain:'plain'}),47,objective)
  assert.deepEqual(bridgeOptions(far,20),[{at:11,connectsAll:false},{at:19,connectsAll:false}])
})

test('Partial crossings remain available in the original order when no single bridge solves all', () => {
  const split=edit(banks([2,5]),63,objective)
  assert.deepEqual(bridgeOptions(split,0),bridgeCandidates(banks(),0).map(at=>({at,connectsAll:false})))
  assert.ok(bridgeOptions(edit(split,16,bridge),63).every(option=>option.connectsAll))
})

test('All proposed single crossings repair the isolated objective including cell zero', () => {
  const s = banks()
  const before = structuredClone(s)
  const at = readiness(s).isolatedAt
  assert.equal(at,0)
  const sites = bridgeCandidates(s,at)
  assert.equal(sites[0],16)
  assert.deepEqual(sites.slice().sort((a,b)=>a-b),[16,17,18,19,20,21,22,23])
  for (const cell of sites) {
    const fixed = edit(s,cell,bridge)
    assert.ok(checkMap(fixed).scenario)
    assert.deepEqual(bridgeCandidates(fixed,at),[])
  }
  assert.deepEqual(s,before)
})

test('Exclude sea, two-cell water, isolated pools and bridges already built', () => {
  let s = banks([2,3])
  assert.deepEqual(bridgeCandidates(s,0),[])
  s = edit(s,26,bridge)
  assert.deepEqual(bridgeCandidates(s,0).sort((a,b)=>a-b),[18,19])
  s = edit(s,18,{...river,sea:true})
  assert.deepEqual(bridgeCandidates(s,0),[19])
  s = edit(s,19,{...river,sea:true})
  assert.deepEqual(bridgeCandidates(s,0),[])
  s = banks()
  for (let i=16;i<=23;i++) s=edit(s,i,{...river,sea:true})
  s = edit(s,50,river)
  assert.deepEqual(bridgeCandidates(s,0),[])
})

test('Respect the specified target even when a different isolated unit takes priority', () => {
  const s = edit(banks([2,5]),63,deploy('red'))
  assert.equal(readiness(s).isolatedAt,63)
  const north = bridgeCandidates(s,0)
  const south = bridgeCandidates(s,63)
  assert.equal(north.length,8)
  assert.equal(south.length,8)
  for (const at of north) {
    assert.ok(at>=16 && at<24)
    const next = edit(s,at,bridge)
    assert.equal(readiness(next).isolatedAt,63)
    assert.ok(checkMap(edit(next,south[0],bridge)).scenario)
  }
  for (const at of south) {
    assert.ok(at>=40 && at<48)
    assert.equal(readiness(edit(s,at,bridge)).isolatedAt,0)
  }
})

test('No suggestions for empty islands, stale or invalid targets and absent anchors', () => {
  const s = banks([2,5])
  for (const at of [-1,1.5,64,16,32,33,63]) assert.deepEqual(bridgeCandidates(s,at),[])
  assert.deepEqual(bridgeCandidates({...s,units:[]},0),[])
  assert.deepEqual(bridgeCandidates(edit(s,0,{type:'objective',owner:null}),0),[])
  const reordered = {...s,units:[...edit(s,63,deploy('red')).units].reverse()}
  assert.deepEqual(bridgeCandidates(reordered,0),[])
  assert.equal(bridgeCandidates(reordered,32).length,8)
})

// 只有首支部队和目标两处需要接通。逐个河格实际架桥，用原校验判断是否能开局。
test('Every eligible river matches a real independent bridge edit and workshop validation', () => {
  let seed = 1914
  const pick = n => ((seed=Math.imul(seed,1664525)+1013904223>>>0)>>>8)%n
  let positives=0, negatives=0, connected=0
  for (let run=0;run<180;run++) {
    const width=8+pick(4), height=6+pick(4)
    let s=blankMap('单桥验算',width,height)
    const start=pick(s.cells.length)
    const target=(start+1+pick(s.cells.length-1))%s.cells.length
    s=edit(s,start,deploy('blue'))
    s=edit(s,target,deploy('red'))
    s=edit(s,target,objective)
    for (let i=0;i<s.cells.length;i++) {
      if (i===start || i===target) continue
      const tile=pick(10)
      if (tile<5) s=edit(s,i,{...river,sea:tile===0})
      if (tile===5) s=edit(s,i,bridge)
      if (tile===6) s=edit(s,i,{type:'terrain',terrain:'hill'})
    }
    const actual=bridgeCandidates(s,target)
    assert.deepEqual(bridgeCandidates(s,target),actual)
    if (checkMap(s).scenario) {
      connected++
      assert.deepEqual(actual,[])
      continue
    }
    assert.equal(readiness(s).isolatedAt,target)
    const expected=[]
    s.cells.forEach((cell,at)=>{
      if (cell.terrain!=='river'||cell.sea) return
      if (checkMap(edit(s,at,bridge)).scenario) { expected.push(at); positives++ }
      else negatives++
    })
    assert.deepEqual(actual.slice().sort((a,b)=>a-b),expected,'Scenario '+run)
  }
  assert.ok(positives>0 && negatives>0 && connected>0)
  console.log('Random workshop scenarios:',180,'connected:',connected,'successful bridges:',positives,'ineffective bridges:',negatives)
})
