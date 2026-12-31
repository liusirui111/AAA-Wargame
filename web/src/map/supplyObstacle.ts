import type { Side, State, Unit } from '../types'
import { neighbors } from './geometry.ts'
import { estimateSupply } from './operations'

// 只在本方断供详情展开时调用。没有据点沿用详情原有提示。
export function supplyObstacle(s: State, side: Side, u: Unit): { text: string; at?: number } | null {
  if (s.winner || u.side !== side || !u.cutOff || !s.cells.some(c => c.objective && c.owner === side)) return null
  const occupied = new Set(s.units.filter(v => v.side !== side && s.visible?.[v.at]).map(v => v.at))
  const pinched = new Set(estimateSupply(s, u).pinched)
  const blocked = (at: number) => occupied.has(at) || pinched.has(at)
  const back = new Int32Array(s.cells.length)
  function search(avoid: boolean) {
    back.fill(-1)
    back[u.at] = u.at
    const queue = [u.at]
    for (let i = 0; i < queue.length; i++) {
      const at = queue[i]
      const cell = s.cells[at]
      if (cell.objective && cell.owner === side) return at
      for (const next of neighbors(at, s.width, s.height)) {
        if (next < 0 || back[next] !== -1 || s.cells[next].terrain === 'river' || (avoid && blocked(next))) continue
        back[next] = at
        queue.push(next)
      }
    }
    return -1
  }
  // 未目视处全部按可通行处理。只要仍有可能的绕路，就不能归因于某个目视障碍。
  if (search(true) >= 0) return { text: '断供原因未确认，当前目视情报不足以判定断点。' }
  const source = search(false)
  if (source < 0) return { text: '地形阻隔，本部与所有己方据点之间均无连续陆路。' }
  // 在一条地形最短路上取靠近本部的首个可见障碍，不声称它是唯一断点。
  let at = source
  for (let n = source; n !== u.at; n = back[n]) {
    if (blocked(n)) at = n
  }
  return { at, text: occupied.has(at) ? '目视敌军占格' : '目视敌军夹击空格' }
}
