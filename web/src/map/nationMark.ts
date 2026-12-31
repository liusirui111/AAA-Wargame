import type { Unit } from '../types'
import type { Pen } from './ink'

const german = { text: '德', fill: '#242d36', ink: '#fff7dc' }
const austrian = { text: '奥', fill: '#ffcf56', ink: '#382217' }

// 只读棋子自身的公开国别。红色底板始终表示同盟阵营，不从位置或番号推断国别。
export function nationMark(unit: Unit) {
  if (unit.side !== 'red') return
  if (unit.nation === 'germany') return german
  if (unit.nation === 'austria') return austrian
}

export function nationBadge(c: Pen, unit: Unit, x: number, y: number, size: number) {
  const mark = nationMark(unit)
  if (!mark) return
  c.save()
  c.translate(x, y)
  const plaque = new Path2D()
  plaque.roundRect(-size * 0.55, -size / 2, size * 1.1, size, size * 0.14)
  c.strokeStyle = '#443326'
  c.lineWidth = size * 0.17
  c.stroke(plaque)
  c.fillStyle = mark.fill
  c.fill(plaque)
  c.strokeStyle = '#fff0bf'
  c.lineWidth = size * 0.055
  c.stroke(plaque)
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  c.font = 'bold ' + Math.round(size * 0.81) + 'px "Microsoft YaHei",sans-serif'
  c.fillStyle = mark.ink
  c.fillText(mark.text, 0, size * 0.04)
  c.restore()
}
