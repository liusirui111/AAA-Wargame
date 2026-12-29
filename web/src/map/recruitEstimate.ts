import { marchMinutes } from '../march.ts'
import type { Cell, Kind, Scenario, Side } from '../types'
import { neighbors } from './geometry.ts'

type TerrainMap = Pick<Scenario, 'width' | 'height' | 'cells'>
type Branch = { kind: Kind; level: number; minutes: number }
type TownStatus = (at: number, ownTown: boolean) => { canRecruit: boolean; level: number }

export type RecruitEstimate = {
  at: number
  kind: Kind
  training: number
  march: number
  total: number
}

export type RecruitComparison = {
  reason: 'invalid-target' | 'water-target' | 'no-recruits' | 'unreachable' | null
  estimates: RecruitEstimate[]
  unreachable: number[]
}

function land(cell: Cell) {
  return !cell.sea && cell.terrain !== 'river'
}

// 每种兵从目标反向搜索一次，按整数分钟分桶。正向走入当前格，耗时取当前格地形。
function costsTo(map: TerrainMap, target: number, kind: Kind, origins: number[]) {
  const { width, height, cells } = map
  const pending = new Set(origins)
  const cost = new Int32Array(cells.length).fill(-1)
  cost[target] = 0
  const buckets = new Map<number, number[]>([[0, [target]]])
  for (let minute = 0; buckets.size; minute++) {
    const bucket = buckets.get(minute)
    if (!bucket) continue
    buckets.delete(minute)
    for (const at of bucket) {
      if (cost[at] !== minute) continue
      pending.delete(at)
      if (!pending.size) return cost
      for (const from of neighbors(at, width, height)) {
        if (from < 0 || !land(cells[from])) continue
        const next = minute + marchMinutes(kind, cells[at], cells[from])
        if (cost[from] >= 0 && cost[from] <= next) continue
        cost[from] = next
        const group = buckets.get(next)
        if (group) group.push(from)
        else buckets.set(next, [from])
      }
    }
  }
  return cost
}

// 由据点面板传入现有兵种表和本方可征状态。仅估算现在开训、按时在城内落位、沿空路行军的分钟数。
// 不读取部队、视野或旧情报。实际落位可能在邻格，也可能排队、改道或无法出发。
export function recruitEstimates(
  map: TerrainMap, side: Side, target: number, branches: readonly Branch[], status: TownStatus,
): RecruitComparison {
  const estimates: RecruitEstimate[] = []
  if (!Number.isInteger(target) || !map.cells[target]) return { reason: 'invalid-target', estimates, unreachable: [] }
  if (!land(map.cells[target])) return { reason: 'water-target', estimates, unreachable: [] }

  const towns: { at: number; level: number }[] = []
  map.cells.forEach((cell, at) => {
    if (cell.terrain !== 'town' || !cell.objective || cell.owner !== side) return
    const { canRecruit, level } = status(at, true)
    if (canRecruit) towns.push({ at, level })
  })
  const blocked = new Set<number>()
  for (const { kind, level, minutes } of branches) {
    const origins = towns.filter(t => t.level >= level).map(t => t.at)
    if (!origins.length) continue
    const costs = costsTo(map, target, kind, origins)
    for (const at of origins) {
      const march = costs[at]
      if (march < 0) blocked.add(at)
      else estimates.push({ at, kind, training: minutes, march, total: minutes + march })
    }
  }
  estimates.sort((a, b) => a.total - b.total || a.training - b.training || a.at - b.at)
  const unreachable = [...blocked].sort((a, b) => a - b)
  const reason = estimates.length ? null : unreachable.length ? 'unreachable' : 'no-recruits'
  return { reason, estimates, unreachable }
}
