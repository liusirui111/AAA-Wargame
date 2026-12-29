import test from 'node:test'
import assert from 'node:assert/strict'
import { begin, blankMap, change, paint } from './model.ts'
import { previewUnitLine, confirmUnitLine } from './unitLine.ts'

const brush = { type: 'unit', side: 'blue', kind: 'infantry' }

test('沿线跳过河海和已占格，桥上可部署，整批只需一次撤销', () => {
  const map = blankMap('桥头', 8, 6)
  map.cells[1] = { terrain: 'river' }
  map.cells[2] = { terrain: 'bridge' }
  map.cells[3] = { terrain: 'river', sea: true }
  const history = begin(paint(map, 4, { ...brush, side: 'red' }).scenario)
  const preview = previewUnitLine(history.present, [0, 5], brush)
  assert.deepEqual(preview.places, [0, 2, 5])
  assert.deepEqual(preview.skipped.map(item => item.reason), ['river', 'sea', 'occupied'])
  assert.equal(history.present.units.length, 1)
  const result = confirmUnitLine(history.present, preview)
  const after = change(history, result.scenario)
  assert.deepEqual(after.present.units.map(u => u.at), [4, 0, 2, 5])
  assert.equal(change(after, 'undo').present, history.present)
  assert.equal(change(change(after, 'undo'), 'redo').present, after.present)
  assert.ok(confirmUnitLine(after.present, preview).message)
})

test('双方达到上限可以确认，超过上限禁止部分部署', () => {
  let map = blankMap('满编', 10, 8)
  for (let i = 0; i < 62; i++) map = paint(map, i, { ...brush, side: i % 2 ? 'blue' : 'red' }).scenario
  const full = previewUnitLine(map, [62, 63], brush)
  assert.equal(confirmUnitLine(map, full).scenario.units.length, 64)
  const overflow = previewUnitLine(map, [62, 64], brush)
  assert.ok(confirmUnitLine(map, overflow).message)
  assert.equal(map.units.length, 62)
})
