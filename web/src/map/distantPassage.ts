import type { State, Unit } from '../types'
import { marchMinutes } from '../march.ts'
import { neighbors } from './geometry.ts'

// 普通预览不允许友军终点。到经过格按引擎同样的耗时、借道次数和格号顺序搜索。
export function distantPassage(s: State, unit: Unit, via: number) {
  const known = new Map(s.units.filter(v => v.side === unit.side || s.visible?.[v.at]).map(v => [v.at, v.side]))
  if (known.get(via) !== unit.side || via === unit.at) return '友军已离开，请重新选点'
  const cost = new Int32Array(s.cells.length).fill(-1)
  const prev = new Int32Array(s.cells.length)
  const queue = [{ at: unit.at, value: 0 }]
  cost[unit.at] = 0
  while (queue.length) {
    const { at, value } = queue.pop()!
    if (value !== cost[at]) continue
    if (at === via) break
    for (const i of neighbors(at, s.width, s.height)) {
      if (i < 0 || s.cells[i].terrain === 'river' || (known.has(i) && known.get(i) !== unit.side)) continue
      const next = value + 64 * marchMinutes(unit.kind, s.cells[i], s.cells[at]) + Number(known.has(i))
      if (cost[i] >= 0 && cost[i] <= next) continue
      cost[i] = next
      prev[i] = at
      let lo = 0, hi = queue.length
      while (lo < hi) {
        const mid = (lo + hi) >>> 1
        const v = queue[mid]
        if (v.value > next || (v.value === next && v.at > i)) lo = mid + 1
        else hi = mid
      }
      queue.splice(lo, 0, { at: i, value: next })
    }
  }
  if (cost[via] < 0) return '按已知敌情无法抵达该友军'
  const path: number[] = []
  for (let at = via; at !== unit.at; at = prev[at]) path.push(at)
  path.reverse()
  const around = (at: number) => neighbors(at, s.width, s.height)
  const dir = around(prev[via]).indexOf(via)
  const seen = new Set([unit.at, ...path])
  const lines = [[via]]
  for (const line of lines) {
    const cells = around(line[line.length - 1])
    for (const k of [dir, (dir + 1) % 6, (dir + 5) % 6]) {
      const at = cells[k]
      if (at < 0 || seen.has(at) || s.cells[at].terrain === 'river') continue
      seen.add(at)
      // 低13位绑定出口。服务端重算结果有变化时整条拒绝。
      if (!known.has(at)) return { at, count: line.length, path: [...path, ...line.slice(1), at], command: (via + 1) * 8192 + at }
      if (known.get(at) === unit.side) lines.push([...line, at])
    }
  }
  return '友军后方没有可用落脚格'
}
