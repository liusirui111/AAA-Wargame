import type { Army, State } from '../types'
import { neighbors } from './geometry.ts'

export type End = 'first' | 'last'
const compass = ['东', '东南', '西南', '西', '西北', '东北']

export function sameFront(army: Army, base: number[]) {
  return army.mode === 'defend' && army.front?.length === base.length &&
    army.front.every((at, i) => at === base[i])
}

// 原线顺序即首尾方向。只依据公开地形筛选端点，不读取敌情或推测占位。
export function frontChoices(s: Pick<State, 'width' | 'height' | 'cells'>, base: number[], end: End) {
  const first = end === 'first'
  const anchor = base[first ? 0 : base.length - 1]
  const valid = base.length > 0 && base.length <= 96 && new Set(base).size === base.length
  const remaining = first ? base.slice(1) : base.slice(0, -1)
  // 旧防线可能跨河，不能删去最后一个能驻军的格子。
  const short = valid && remaining.some(at => !s.cells[at].sea && s.cells[at].terrain !== 'river') ? remaining : null
  const directions = valid ? neighbors(anchor, s.width, s.height).map((at, i) => {
    const cell = s.cells[at]
    const reason = !cell ? '边界' : cell.sea ? '海面' : cell.terrain === 'river' ? '河面'
      : base.includes(at) ? '已在线上' : base.length >= 96 ? '已达上限' : ''
    const line = reason ? null : first ? [at, ...base] : [...base, at]
    return { at, direction: compass[i], reason, line }
  }) : []
  return { anchor, short, directions }
}
