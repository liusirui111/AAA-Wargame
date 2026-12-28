import test from 'node:test'
import assert from 'node:assert/strict'
import { easternFront } from '../east.ts'
import { Camera } from './camera.ts'
import { observation } from './observation.ts'
import { strategicLabels, strategicNames } from './strategicNames.ts'

class Pen {
  fills = []
  texts = []
  measureText(text) { return { width: text.length * 13 } }
  stroke() {}
  fill() { this.fills.push(this.fillStyle) }
  fillText(text) { this.texts.push(text) }
  strokeText() {}
  save() {}
  restore() {}
  beginPath() {}
  arc() {}
}
globalThis.Path2D = class {
  moveTo() {}
  lineTo() {}
  closePath() {}
  roundRect() {}
}

function camera(s) {
  const cam = new Camera()
  cam.resize(1200, 740, s.width, s.height)
  return cam
}

function checkSpacing(labels, blocked) {
  const used = blocked.slice()
  for (const label of labels) {
    assert(!used.some(b => Math.abs(label.x - b.x) * 2 < label.w + b.w &&
      Math.abs(label.y - b.y) * 2 < label.h + b.h))
    used.push(label)
  }
}

test('Strategic overview prioritizes headquarters, sea names and public scores around markers', () => {
  const s = easternFront
  const cam = camera(s)
  for (const [width, height] of [[1200, 740], [960, 540], [800, 600], [640, 400]]) {
    cam.resize(width, height, s.width, s.height)
    cam.reset()
    const blocked = s.units.map(unit => ({ ...cam.cell(unit.at), w: 12, h: 9 }))
    const { labels, dots } = strategicLabels(new Pen(), cam, s.cells, blocked)
    checkSpacing(labels, blocked)
    const cities = labels.filter(label => label.badge)
    assert.equal(dots.length, 0)
    assert.equal(cities.length, s.cells.filter(cell => cell.objective).length)
    assert.equal(cities.reduce((total, item) => total + item.site.value, 0), 100)
    assert.equal(cities.filter(label => label.site.cell.hq && label.text).length, 6)
    assert.equal(labels.filter(label => label.site.cell.sea).length, 2)
    assert(labels.some(label => label.site.cell.terrain === 'hill'))
  }
})

test('Custom objectives default to one point and occupied headquarters retain the crown in current colors', () => {
  const cam = camera({ width: 12, height: 8 })
  const cells = Array.from({ length: 96 }, () => ({ terrain: 'plain' }))
  cells[40] = { terrain: 'town', objective: true, name: '中枢', hq: 'red', owner: 'blue', vp: 20 }
  cells[44] = { terrain: 'town', objective: true, vp: 0 }
  cells[75] = { terrain: 'town', objective: true }
  const blocked = [40, 52, 41].map(i => ({ ...cam.cell(i), w: 70, h: 70 }))
  const c = new Pen()
  const { labels } = strategicLabels(c, cam, cells, blocked)
  checkSpacing(labels, blocked)
  strategicNames(c, cam, cells, blocked)
  assert.deepEqual(c.texts, ['20', '中枢', '1', '1'])
  assert(c.fills.includes('#164e82') && c.fills.includes('#ffd058'))
  assert(!c.fills.includes('#9d3528'))
})

test('Hidden enemy placement cannot displace city labels', () => {
  const s = easternFront
  const cam = camera(s)
  const visible = s.cells.map(() => false)
  const layout = units => {
    const intel = observation({ side: 'red', scenario: { ...s, units, minute: 1, visible } })
    const blocked = intel.units.map(unit => ({ ...cam.cell(unit.at), w: 14, h: 11 }))
    return strategicLabels(new Pen(), cam, s.cells, blocked)
  }
  assert.deepEqual(layout(s.units), layout(s.units.filter(u => u.side === 'red')))
})
