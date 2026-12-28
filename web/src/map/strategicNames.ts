import type { Cell } from '../types'
import type { Camera } from './camera.ts'
import { clamp, dot, line, type Pen, type Point } from './ink.ts'

export type LabelBox = Point & { w: number; h: number }
type Site = Point & { cell: Cell; at: number; value: number }
type Label = LabelBox & { site: Site; text: string; font: number; badge: number; span: number }
const colors = { blue: '#164e82', red: '#9d3528' }
const face = '"Songti SC", "SimSun", "Noto Serif CJK SC", serif'

function free(cam: Camera, taken: LabelBox[], box: LabelBox) {
  const { x, y, w, h } = box
  return x >= w / 2 + 2 && y >= h / 2 + 2 && x + w / 2 <= cam.width - 2 && y + h / 2 <= cam.height - 2 &&
    !taken.some(r => Math.abs(x - r.x) * 2 < w + r.w && Math.abs(y - r.y) * 2 < h + r.h)
}

// 地名排版只接收公开地形和已经筛过视野的占位框，不能以敌方实际兵力推算留白。
export function strategicLabels(c: Pen, cam: Camera, cells: Cell[], avoid: LabelBox[]) {
  const step = cam.spacing, far = step < 26
  const taken = avoid.slice()
  const sites: Site[] = []
  cells.forEach((cell, at) => {
    if (!cell.objective && !cell.name) return
    const { x, y } = cam.cell(at)
    if (x < 0 || x > cam.width || y < 0 || y > cam.height) return
    sites.push({ cell, at, x, y, value: cell.objective ? cell.vp || 1 : 0 })
  })
  sites.sort((a, b) => Number(!!b.cell.hq) - Number(!!a.cell.hq) || b.value - a.value ||
    Number(!!b.cell.sea) - Number(!!a.cell.sea))
  const labels: Label[] = []
  const dots: Site[] = []
  for (const site of sites) {
    const { cell, x, y, value } = site
    const name = cell.name ?? ''
    if (!value) {
      const region = cell.sea || cell.terrain === 'hill' || cell.terrain === 'river'
      if (!region && step < 15) continue
      const font = region ? clamp(step * .29, 13, 20) : clamp(step * .24, 11, 15)
      c.font = '600 ' + font + 'px ' + face
      const span = Math.min(c.measureText(name).width + (region ? (name.length - 1) * font * .36 : 0), 155)
      for (const dy of far && region ? [0, -.6, .6, -1.3, 1.3] : [0, -.46, .46]) {
        const box = { x, y: y + dy * step, w: span + 10, h: font + 8 }
        if (!free(cam, taken, box)) continue
        labels.push({ site, ...box, font, span, text: name, badge: 0 })
        taken.push(box)
        break
      }
      continue
    }
    const hq = !!cell.hq
    const major = hq || value >= 4
    const font = clamp(step * .24, far ? 11 : 12, 16) + (hq ? 2 : major ? 1 : 0)
    const badge = Math.max(14, font + 3) + (value >= 10 ? 5 : 0)
    c.font = '800 ' + font + 'px ' + face
    const show = name && (hq || step >= 15 || (value >= 3 && step >= 11) || (major && step >= 8))
    const rise = hq ? 6 : 0
    const distance = far ? 3 : Math.min(step * .32, 52)
    let placed = false
    for (const text of show ? [name, ''] : ['']) {
      const span = text ? Math.min(c.measureText(text).width, font * (far ? 5 : 7)) : 0
      const w = badge + (text ? span + 5 : 0) + 5, h = font + rise + 8
      const dx = distance + w / 2, dy = distance + h / 2
      const candidates = [
        [0, dy], [0, -dy], [dx, 0], [-dx, 0],
        [dx * .78, dy], [-dx * .78, dy], [dx * .78, -dy], [-dx * .78, -dy],
        [0, dy + h * .78], [0, -dy - h * .78],
      ]
      if (far && !text) candidates.unshift([0, 0])
      // 城市群中的小城优先保留分值。挤在军标之间时，用第二圈空位和引线说明归属。
      if (!text || hq) {
        for (const sign of [-1, 1]) {
          const side = sign * (dx + w * .68), vertical = sign * (dy + h * .78)
          candidates.push([side, 0], [side, dy], [side, -dy], [dx, vertical], [-dx, vertical])
        }
      }
      if (!text && far) {
        for (let k = 0; k < 16; k++) {
          const angle = k * Math.PI / 8
          candidates.push([Math.cos(angle) * 38, Math.sin(angle) * 38])
        }
      }
      for (const [tx, ty] of candidates) {
        const box = { x: x + tx, y: y + ty, w, h }
        if (!free(cam, taken, box)) continue
        labels.push({ site, ...box, text, font, badge, span })
        taken.push(box)
        placed = true
        break
      }
      if (placed) break
    }
    // 狭窄的全图预览再尝试小号分章，仍然不压住军标或已有城市。
    if (!placed && far && !hq) {
      const small = value < 10 ? 11 : 15
      for (const distance of [0, 14, 23, 32, 41]) {
        for (let k = 0; k < (distance ? 20 : 1); k++) {
          const angle = k * Math.PI / 10
          const box = { x: x + distance * Math.cos(angle), y: y + distance * Math.sin(angle), w: small + 4, h: 16 }
          if (!free(cam, taken, box)) continue
          labels.push({ site, ...box, text: '', font: 9, badge: small, span: 0 })
          taken.push(box)
          placed = true
          break
        }
        if (placed) break
      }
    }
    if (!placed) dots.push(site)
  }
  return { labels, dots }
}

function crown(c: Pen, x: number, y: number, w: number) {
  const shape = new Path2D()
  shape.moveTo(x - w * .39, y)
  shape.lineTo(x - w * .51, y - 6)
  shape.lineTo(x - w * .18, y - 3)
  shape.lineTo(x, y - 8)
  shape.lineTo(x + w * .18, y - 3)
  shape.lineTo(x + w * .51, y - 6)
  shape.lineTo(x + w * .39, y)
  shape.closePath()
  line(c, shape, '#523511', 2.2)
  c.fillStyle = '#ffd058'
  c.fill(shape)
  line(c, shape, '#ffed99', .85)
  dot(c, x, y - 2.3, 1.15, '#78461a')
}

function owner(cell: Cell) {
  return cell.owner ? colors[cell.owner] : '#856333'
}

function city(c: Pen, label: Label) {
  const { site, x, y, text, font, badge, span } = label
  const hq = !!site.cell.hq
  const cy = y + (hq ? 3 : 0), cx = text ? x - (span + 5) / 2 : x
  const h = font + 3
  const shield = new Path2D()
  shield.roundRect(cx - badge / 2, cy - h / 2, badge, h, hq ? 3 : h * .43)
  line(c, shield, '#44341e', 3.8)
  line(c, shield, hq ? '#ffce58' : '#fff0c9', 2.4)
  c.fillStyle = owner(site.cell)
  c.fill(shield)
  if (hq) crown(c, cx, cy - h / 2, badge)
  c.textAlign = 'center'
  c.font = 'bold ' + font + 'px Georgia, "Microsoft YaHei", sans-serif'
  c.fillStyle = '#fff9d9'
  c.fillText(String(site.value), cx, cy - .45, badge - 3)
  if (!text) return
  const left = cx + badge / 2 + 5
  c.textAlign = 'left'
  c.font = '800 ' + font + 'px ' + face
  c.lineWidth = Math.max(font * .32, 4)
  c.strokeStyle = hq ? '#ffedb6' : '#fff2d6'
  c.strokeText(text, left, cy + .7, span)
  c.fillStyle = '#302517'
  c.fillText(text, left, cy + .7, span)
}

function regionName(c: Pen, { site, x, y, text, font, span }: Label) {
  const water = site.cell.sea || site.cell.terrain === 'river'
  c.font = '600 ' + font + 'px ' + face
  c.textAlign = 'center'
  c.strokeStyle = water ? '#c9e6e1cb' : '#f6e8c4cb'
  c.fillStyle = water ? '#245471' : '#674925'
  c.lineWidth = 3
  const chars = Array.from(text)
  const advance = span / chars.length
  for (let i = 0; i < chars.length; i++) {
    const left = x + (i + .5 - chars.length / 2) * advance
    c.strokeText(chars[i], left, y, advance)
    c.fillText(chars[i], left, y, advance)
  }
}

export function strategicNames(c: Pen, cam: Camera, cells: Cell[], avoid: LabelBox[]) {
  c.save()
  c.textBaseline = 'middle'
  c.lineJoin = 'round'
  const { labels, dots } = strategicLabels(c, cam, cells, avoid)
  // 先画引线再印字，远景的城徽也能追溯到真实格心。
  for (const { site, x, y, badge, w, h } of labels) {
    if (!badge) continue
    const dx = x - site.x, dy = y - site.y
    const d = Math.hypot(dx, dy)
    if (!d) continue
    const occupied = avoid.some(r => Math.abs(site.x - r.x) * 2 < r.w && Math.abs(site.y - r.y) * 2 < r.h)
    const gap = Math.min(d * .9, Math.max(3, cam.spacing * (occupied ? .46 : .18))) / d
    const stop = 1 - Math.min(dx ? w / 2 / Math.abs(dx) : 1, dy ? h / 2 / Math.abs(dy) : 1)
    if (!occupied && cam.spacing < 26) {
      dot(c, site.x, site.y, 3.6, '#fff1c8')
      dot(c, site.x, site.y, 2.5, owner(site.cell))
    }
    if (stop <= gap) continue
    const path = new Path2D()
    path.moveTo(site.x + gap * dx, site.y + gap * dy)
    path.lineTo(site.x + stop * dx, site.y + stop * dy)
    line(c, path, '#fff0c8d6', 2.6)
    line(c, path, owner(site.cell), 1.1)
  }
  for (const site of dots) {
    dot(c, site.x, site.y, 4, site.cell.hq ? '#ffcc54' : '#fff3d1')
    dot(c, site.x, site.y, 3, owner(site.cell))
  }
  for (const label of labels) {
    if (label.badge) city(c, label)
    else regionName(c, label)
  }
  c.restore()
}
