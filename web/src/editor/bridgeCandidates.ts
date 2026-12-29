import type { Scenario } from '../types'
import { neighbors } from '../map/geometry.ts'

// 现有桥梁按陆地通行。对紧邻本区的河格只记距离，不从水面继续扩散。
function bankDistances({ cells, width, height }: Scenario, start: number) {
  const distance = new Int32Array(cells.length).fill(-1)
  distance[start] = 0
  const queue = [start]
  for (let head = 0; head < queue.length; head++) {
    const at = queue[head]
    for (const next of neighbors(at, width, height)) {
      if (next < 0 || distance[next] >= 0 || cells[next].sea) continue
      distance[next] = distance[at] + 1
      if (cells[next].terrain !== 'river') queue.push(next)
    }
  }
  return distance
}

// 起点区、目标区已有距离表。其余只标记有部队或据点的陆区，每个陆格至多入队一次。
function otherRegions(s: Scenario, from: Int32Array, to: Int32Array) {
  const ids = new Uint16Array(s.cells.length)
  let count = 0
  function mark(start: number) {
    if (from[start] >= 0 || to[start] >= 0 || ids[start]) return
    ids[start] = ++count
    const queue = [start]
    for (let head = 0; head < queue.length; head++) {
      for (const next of neighbors(queue[head], s.width, s.height)) {
        if (next < 0 || ids[next] || s.cells[next].terrain === 'river') continue
        ids[next] = count
        queue.push(next)
      }
    }
  }
  for (const unit of s.units) mark(unit.at)
  s.cells.forEach((cell, at) => { if (cell.objective) mark(at) })
  return { ids, count }
}

// 只建议一次架桥就能接通指定部队或据点的位置，不保证同时解决其他隔离点。
export function bridgeOptions(s: Scenario, target: number): { at: number; connectsAll: boolean }[] {
  const start = s.units[0]?.at
  const cell = s.cells[target]
  if (start === undefined || !cell || cell.terrain === 'river' || start === target) return []
  if (!cell.objective && !s.units.some(unit => unit.at === target)) return []

  const from = bankDistances(s, start)
  if (from[target] >= 0) return []
  const to = bankDistances(s, target)
  const sites: number[] = []
  s.cells.forEach((c, at) => {
    if (c.terrain === 'river' && !c.sea && from[at] >= 0 && to[at] >= 0) sites.push(at)
  })
  if (!sites.length) return []
  const { ids, count } = otherRegions(s, from, to)
  // 新桥本身必须与每个额外陆区相邻。多个邻格属于同一陆区时只计一次。
  const options = sites.map(at => {
    if (!count) return { at, connectsAll: true }
    const adjacent = new Set<number>()
    for (const next of neighbors(at, s.width, s.height)) {
      if (next >= 0 && ids[next]) adjacent.add(ids[next])
    }
    return { at, connectsAll: adjacent.size === count }
  })
  // 先选能接通全部部队和据点的桥位，同类候选保留原有排序。
  // 优先选架桥后两端最短路格数少的地点，同长时靠近目标，再按格号排序。
  return options.sort(({ at: a, connectsAll: fullA }, { at: b, connectsAll: fullB }) =>
    Number(fullB) - Number(fullA) || (from[a] + to[a]) - (from[b] + to[b]) || to[a] - to[b] || a - b)
}

export function bridgeCandidates(s: Scenario, target: number): number[] {
  return bridgeOptions(s, target).map(site => site.at)
}
