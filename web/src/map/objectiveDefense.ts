import type { Side, State } from '../types'
import { neighbors } from './geometry.ts'

// 按快照中的当前格统计，不把行军终点、训练队列或过期目击当成驻军和威胁。
export function objectiveDefense(state: State, side: Side) {
  const garrison = new Map<number, boolean>()
  const enemies = new Set<number>()
  for (const unit of state.units) {
    if (unit.side === side) garrison.set(unit.at, !!unit.routed)
    else if (!state.winner && state.visible?.[unit.at]) enemies.add(unit.at)
  }
  return (at: number) => {
    const cell = state.cells[at]
    if (!cell.objective || cell.owner !== side) return null
    const routed = garrison.get(at) === true
    const empty = !garrison.has(at) || routed
    const adjacent = enemies.size
      ? neighbors(at, state.width, state.height).filter(n => n >= 0 && enemies.has(n)).length
      : 0
    return { empty, routed, adjacent, homeHQ: cell.hq === side }
  }
}
