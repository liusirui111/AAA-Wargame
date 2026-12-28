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

export function marchEstimate(cells: Cell[], unit: Unit) {
  const origin = cells[unit.at]
  const next = unit.path?.[0]
  if (next === undefined) {
    return { terrain: origin.terrain, duration: marchMinutes(unit.kind, origin), road: false, remaining: 0, total: 0 }
  }
  const destination = cells[next]
  const duration = marchMinutes(unit.kind, destination, origin)
  // 与引擎一致，先还原本段已走的整数分钟，再累加后续各段。
  const remaining = duration - Math.round(unit.progress * duration)
  let total = remaining
  const path = unit.path!
  for (let i = 1; i < path.length; i++) {
    total += marchMinutes(unit.kind, cells[path[i]], cells[path[i - 1]])
  }
  return { terrain: destination.terrain, duration, road: !!(origin.road && destination.road), remaining, total }
}
