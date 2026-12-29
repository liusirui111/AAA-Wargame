import { test } from 'node:test'
import assert from 'node:assert/strict'
import { kindLossInterval as delta } from './replayKindLoss.ts'
const frame = (minute, hp = [0, 0, 0], units = [0, 0, 0], kindLossesSince, side = 'blue') => ({
  minute, kindLossesSince, kindLosses: { [side]: hp.map((n, i) => ({ hp: n, units: units[i] })) }
})
const original = frame(8, [19, 1, 50], [1, 0, 0], 5)
test('Separate infantry, cavalry and artillery deltas over a retained interval', () => {
  const current = frame(24, [25, 14, 53], [1, 1, 0], 5)
  const copy = structuredClone([original, current])
  assert.deepEqual(delta(original, current, 'blue'), [{hp:6,units:0},{hp:13,units:1},{hp:3,units:0}])
  assert.deepEqual([original, current], copy)
  assert.equal(delta(original, current, 'blue', true), null)
})
test('Missing frame and side, omitted counts, changed start, bad clocks and counter rollback', () => {
  assert.equal(delta(undefined, original, 'blue'), null)
  for (const after of [
    {minute:9}, frame(9,[25,4,51],[1,0,0],5,'red'), frame(9,[25,4],[1,0],5),
    frame(9,[25,4,51],[1,0,0],6), frame(9,[25,4,51],[1,0,0]), frame(9,[25,4,51],[1,0,0],null),
    frame(8,[25,4,51],[1,0,0],5), frame(7,[25,4,51],[1,0,0],5),
    frame(9,[18,4,51],[1,0,0],5), frame(9,[25,4,51],[0,0,0],5),
    frame(9,[25,4,NaN],[1,0,0],5), frame(9,[25,4,51],[1,0,0.5],5),
    frame(9,[25,4,51],[1,0,-1],5), frame(9,[25,4,51],[1,0],5),
  ]) assert.equal(delta(original, after, 'blue'), null)
  assert.equal(delta({...original,kindLossesSince:10},frame(11,[25,4,51],[1,0,0],10),'blue'),null)
  const hole=frame(9,[25,4,51],[1,0,0],5)
  delete hole.kindLosses.blue[1]
  assert.equal(delta(original,hole,'blue'),null)
})
test('Final visibility cannot fill a missing enemy baseline or affect the viewer', () => {
  for (const side of ['red','blue']) {
    const enemy = side === 'red' ? 'blue' : 'red'
    const start = frame(0,undefined,undefined,undefined,side)
    const end = frame(1,undefined,undefined,0,side)
    end.winner=enemy
    end.kindLosses[enemy]=frame(1,[167,502,40]).kindLosses.blue
    assert.equal(delta(start,end,enemy),null)
    for(const f of [start,end])Object.defineProperty(f.kindLosses,enemy,{get(){throw Error('Enemy counters accessed')}})
    assert.deepEqual(delta(start,end,side),Array.from({length:3},()=>({hp:0,units:0})))
  }
})
