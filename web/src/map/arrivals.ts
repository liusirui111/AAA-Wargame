import type { Side, Unit } from '../types'

export interface Arrivals {
  minute: number
  ids: Set<string>
  pending: string[]
}

export function arrivals(before: Arrivals | null, units: Unit[], side: Side, minute: number): Arrivals {
  const ids = new Set(units.filter(u => u.side === side).map(u => u.id))
  // 首帧和回到更早的存档只建立基线，避免把开局部队算作增援。
  if (!before || before.minute > minute) return { ids, minute, pending: [] }
  const pending = before.pending.filter(id => ids.has(id))
  for (const id of ids) if (!before.ids.has(id)) pending.push(id)
  return { ids, minute, pending }
}
