import type { Scenario, Unit } from '../types'
import { sheet } from './cartography'
import { nationBadge } from './nationMark'
import { clamp, dot, line, type Pen, type Point } from './ink'

// 原创微缩兵模图集保留金属底座。按实际轮廓留出军刀、枪尖与炮口，不切到相邻兵种。
const cuts = {
  blue: { infantry: [5, 54, 525, 447], cavalry: [523, 4, 465, 496], artillery: [994, 98, 530, 403] },
  red: { infantry: [8, 537, 506, 467], cavalry: [520, 504, 470, 500], artillery: [1000, 585, 534, 419] },
} as const
// 东线图集用独立取景框，骑兵军刀越过分格线，仍按主体透明轮廓完整保留。
const eastCuts = {
  blue: { infantry: [5, 89, 493, 412], cavalry: [535, 0, 481, 505], artillery: [1039, 94, 488, 407] },
  red: { infantry: [10, 550, 506, 465], cavalry: [519, 504, 486, 511], artillery: [1024, 581, 505, 434] },
} as const
const atlases = {
  west: { src: './miniatures.png', cuts },
  east: { src: './east-miniatures.png', cuts: eastCuts },
} as const
type AtlasSource = { atlas: (typeof atlases)[keyof typeof atlases]; image: HTMLImageElement }
const gold = '#ffe3a2'
const ivory = '#fff4d6'
const ink = '#241e18'

function mark(c: Pen, x: number, y: number, r: number, text: string, color: string) {
  dot(c, x, y, r + 1.4, ink)
  dot(c, x, y, r + 0.6, gold)
  dot(c, x, y, r - 0.6, color)
  c.fillStyle = ivory
  if (text === '战') {
    const blades = new Path2D()
    for (const k of [-1, 1]) {
      blades.moveTo(x + k * r * 0.46, y + r * 0.48)
      blades.lineTo(x - k * r * 0.46, y - r * 0.5)
      blades.moveTo(x + k * r * 0.55, y + r * 0.16)
      blades.lineTo(x + k * r * 0.16, y + r * 0.52)
    }
    line(c, blades, ivory, Math.max(1.3, r * 0.2))
  } else {
    c.font = 'bold ' + Math.round(r * 1.55) + 'px "Microsoft YaHei",sans-serif'
    c.fillText(text, x, y + 0.7, r * 1.55)
  }
}

function plate(c: Pen, u: Unit, concealed: boolean, size: number, supply: boolean) {
  const w = clamp(size * 0.76, 34, 64),
    h = clamp(size * 0.2, 12, 17)
  const top = Math.round(size * 0.247),
    left = -Math.round(w / 2)
  c.save()
  c.translate(left, top)
  const plaque = new Path2D()
  plaque.roundRect(0, 0, w, h, 2.5)
  line(c, plaque, ink, 3)
  c.fillStyle = u.side === 'blue' ? '#144a74' : '#9d3123'
  c.fill(plaque)
  line(c, plaque, gold, 1.15)
  const start = concealed ? 3 : Math.ceil(w * 0.37)
  const bar = w - start - 3
  if (concealed) {
    const strength = Math.ceil(u.hp / 25)
    for (let i = 0; i < 4; i++) {
      c.fillStyle = i < strength ? '#ffe6c3' : '#4e261f'
      c.fillRect(start + bar * i * 0.25, h * 0.35, bar * 0.25 - 1.15, h * 0.3)
    }
  } else {
    const x = start
    c.fillStyle = '#071b23'
    c.fillRect(x - 1, 2, bar + 2, h - 4)
    if (supply) {
      c.fillStyle = u.cutOff ? '#ff8260' : u.supply < 30 ? '#ffcd73' : '#b7efbd'
      c.font = 'bold ' + Math.floor(h * 0.79) + 'px "Microsoft YaHei",sans-serif'
      c.fillText(u.cutOff ? '断供' : String(u.supply), x + bar / 2, h / 2 + 0.4, bar)
    } else {
      c.fillStyle = u.hp > 60 ? '#d5ed93' : u.hp > 30 ? '#ffbc52' : '#ff6449'
      c.fillRect(x, 2.75, (bar * u.hp) / 100, (h - 6.5) * 0.56)
      c.fillStyle = (u.disruption ?? 0) >= 60 ? '#ff9069' : '#7ce7ed'
      c.fillRect(x, h * 0.5 + 1, bar * (1 - (u.disruption ?? 0) / 100), (h - 6.5) * 0.4)
    }
    c.fillStyle = ivory
    c.font = 'bold ' + Math.round(h * 0.89) + 'px Georgia,serif'
    c.fillText(u.id.match(/\d+$/)?.[0] ?? u.id.slice(0, 2), start * 0.48, h / 2 + 0.4, start - 3)
  }
  c.restore()
}

// 每次只在兵种、状态或显示方式改变时重新制版，地图缩放与平移不逐帧生成兵模。
// 同一兵种共用分级贴图；番号与两条状态条单独按屏幕分辨率排印。
export class MiniatureSet {
  private source?: AtlasSource
  private cache = new Map<string, HTMLCanvasElement>()

  get ready() {
    const image = this.source?.image
    return !!image?.complete && image.naturalWidth > 0
  }

  load(theater: Scenario['theater'], onReady: () => void) {
    const atlas = theater === 'east' ? atlases.east : atlases.west
    if (this.source?.atlas === atlas) return
    this.release()
    const image = new Image()
    const source = { atlas, image }
    this.source = source
    image.onload = () => {
      if (this.source === source) onReady()
    }
    image.src = atlas.src
  }

  release() {
    if (this.source) this.source.image.onload = null
    this.source = undefined
    this.cache.clear()
  }

  private canvas(u: Unit, pixels: number, { atlas, image }: AtlasSource) {
    const n = pixels > 180 ? 360 : pixels > 85 ? 180 : 90
    const key = u.side + u.kind + n
    const old = this.cache.get(key)
    if (old) return old
    const c = sheet(n, n)
    c.imageSmoothingEnabled = true
    c.imageSmoothingQuality = 'high'
    const [x, y, w, h] = atlas.cuts[u.side][u.kind]
    const k = Math.min((0.92 * n) / w, (0.79 * n) / h)
    c.shadowColor = '#231e15a6'
    c.shadowBlur = n * 0.034
    c.shadowOffsetX = n * 0.014
    c.shadowOffsetY = n * 0.024
    c.drawImage(image, x, y, w, h, (n - w * k) / 2, 0.797 * n - h * k, w * k, h * k)
    this.cache.set(key, c.canvas)
    return c.canvas
  }
  paint(
    c: Pen,
    p: Point,
    u: Unit,
    concealed: boolean,
    dugIn: boolean,
    size: number,
    ratio: number,
    supply: boolean,
  ) {
    if (!this.source || !this.ready) return
    const art = this.canvas(u, size * ratio, this.source)
    c.save()
    c.translate(Math.round(p.x), Math.round(p.y))
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.imageSmoothingEnabled = true
    c.imageSmoothingQuality = 'medium'
    c.drawImage(art, -size * 0.5, -size * 0.5, size, size)
    plate(c, u, concealed, size, supply)
    const badge = clamp(size * 0.22, 12, 19)
    nationBadge(c, u, size * 0.335, Math.round(size * 0.247) - badge / 2 - 1, badge)
    const x = size * 0.344,
      y = size * -0.247,
      r = clamp(size * 0.112, 5.1, 9.5)
    if (!concealed) {
      if (u.regroupUntil) mark(c, -x, y, r, '整', '#843420')
      else if (u.stance)
        mark(
          c,
          -x,
          y,
          r,
          { dig: dugIn ? '守' : '筑', scout: '侦', withdraw: '撤', barrage: '炮' }[u.stance],
          '#184538',
        )
      if (u.cutOff && !supply) mark(c, -x, size * 0.16, r, '!', '#b94615')
      if (u.fighting) mark(c, x, y, r, '战', '#9b2e16')
    }
    c.restore()
  }
}
