import type { Side, State } from '../types'
import { neighbors } from './geometry.ts'

export function barrageRisk(state: State, side: Side, target: number) {
  const ring = new Set(neighbors(target, state.width, state.height).filter(at => at >= 0))
  const exposed = state.units.filter(u => u.side === side && ring.has(u.at))
    .map(u => [u.at, u.id] as const)
    .sort(([a], [b]) => a - b)
  return { count: exposed.length, key: JSON.stringify(exposed) }
}
