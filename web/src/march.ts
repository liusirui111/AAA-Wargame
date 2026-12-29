import type { Cell, Kind, Unit } from './types'

const durations = {
  infantry: { road: 16, open: 24, rough: 36, hill: 48 },
  cavalry: { road: 9, open: 14, rough: 28, hill: 35 },
  artillery: { road: 12, open: 30, rough: 60, hill: 75 },
}

export function marchMinutes(kind: Kind, destination: Cell, origin?: Cell) {
  const times = durations[kind]
  if (origin?.road && destination.road) return times.road
  if (destination.terrain === 'hill') return times.hill
  if (destination.terrain === 'forest' || destination.terrain === 'trench') return times.rough
  return times.open
}

// 只沿已下发的路线查看连续友军格，目视敌军和路线末尾都不能当成空地。
export function marchLanding(unit: Unit, units: Unit[]) {
  const path = unit.path
  if (!path?.length) return
  let count = 0
  for (const at of path) {
    const occupant = units.find(other => other.at === at)
    if (occupant?.side === unit.side) {
      count++
      continue
    }
    if (!count) return
    if (occupant) break
    return { count, at }
  }
  return { count }
}

export function marchEstimate(cells: Cell[], unit: Unit, via = 0) {
  const origin = cells[unit.at]
  const next = unit.path?.[0]
  if (next === undefined) {
    return { terrain: origin.terrain, duration: marchMinutes(unit.kind, origin), road: false, remaining: 0, total: 0 }
  }
  const path = unit.path!
  const stop = Math.min(via, path.length - 1)
  const destination = cells[path[stop]]
  let duration = marchMinutes(unit.kind, cells[next], origin)
  for (let i = 1; i <= stop; i++) {
    duration += marchMinutes(unit.kind, cells[path[i]], cells[path[i - 1]])
  }
  // 与引擎一致，先还原本段已走的整数分钟，再累加后续各段。
  const remaining = duration - Math.round(unit.progress * duration)
  let total = remaining
  for (let i = stop + 1; i < path.length; i++) {
    total += marchMinutes(unit.kind, cells[path[i]], cells[path[i - 1]])
  }
  const road = !!origin.road && path.slice(0, stop + 1).every(at => cells[at].road)
  return { terrain: destination.terrain, duration, road, remaining, total }
}
