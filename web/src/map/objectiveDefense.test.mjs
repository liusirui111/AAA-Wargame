import test from 'node:test'
import assert from 'node:assert/strict'
import { objectiveDefense } from './objectiveDefense.ts'

function field(at = 0) {
  const cells = Array.from({ length: 16 }, () => ({ terrain: 'plain' }))
  Object.assign(cells[at], { objective: true, owner: 'blue', hq: 'blue' })
  return { width: 4, height: 4, cells, units: [], visible: cells.map(() => true), winner: '' }
}
const enemy = at => ({ at, side: 'red' })

test('No row wrapping at either edge, including cell zero and an odd row', () => {
  const s = field(3)
  s.units = [2, 4, 6, 7, 8].map(enemy)
  assert.equal(objectiveDefense(s, 'blue')(3).adjacent, 3)
  const odd = field(4)
  odd.units = [0, 1, 3, 5, 8, 9].map(enemy)
  assert.equal(objectiveDefense(odd, 'blue')(4).adjacent, 5)
  const center = field(5)
  center.units = [1, 2, 4, 6, 9, 10].map(enemy)
  assert.equal(objectiveDefense(center, 'blue')(5).adjacent, 6)
})

test('Only visible enemy units count, never memory, unseen positions or final disclosure', () => {
  const s = field()
  s.units = [enemy(1), enemy(5)]
  s.visible[1] = false
  Object.defineProperty(s, 'contacts', { get() { assert.fail('Contact memory accessed') } })
  assert.equal(objectiveDefense(s, 'blue')(0).adjacent, 0)
  s.visible[1] = true
  assert.equal(objectiveDefense(s, 'blue')(0).adjacent, 1)
  assert.equal(objectiveDefense({ ...s, visible: undefined }, 'blue')(0).adjacent, 0)
  for (const winner of ['red', 'blue', 'draw']) {
    assert.equal(objectiveDefense({ ...s, winner }, 'blue')(0).adjacent, 0)
  }
})

test('Marching reinforcements count only after arrival; routed troops leave the objective undefended', () => {
  const s = field()
  const u = { side: 'blue', at: 1, path: [0], progress: 0.99 }
  s.units.push(u)
  assert.equal(objectiveDefense(s, 'blue')(0).empty, true)
  u.at = 0
  u.path = [4]
  assert.equal(objectiveDefense(s, 'blue')(0).empty, false)
  u.routed = true
  assert.deepEqual(objectiveDefense(s, 'blue')(0), { empty: true, routed: true, adjacent: 0, homeHQ: true })
  u.at = 4
  assert.equal(objectiveDefense(s, 'blue')(0).routed, false)
})

test('Loss, neutralization and recapture follow current ownership without changing original headquarters', () => {
  const s = field()
  s.cells[0].owner = 'red'
  assert.equal(objectiveDefense(s, 'blue')(0), null)
  assert.equal(objectiveDefense(s, 'red')(0).homeHQ, false)
  s.cells[0].owner = ''
  assert.equal(objectiveDefense(s, 'red')(0), null)
  s.cells[0].owner = 'blue'
  assert.equal(objectiveDefense(s, 'blue')(0).homeHQ, true)
  s.cells[0].objective = false
  assert.equal(objectiveDefense(s, 'blue')(0), null)
})
