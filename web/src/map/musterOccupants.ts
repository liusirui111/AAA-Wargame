import type { State, Side } from '../types'
import { neighbors } from './geometry.ts'
import { trainingQueue } from './trainingQueue.ts'

// 仅列当前占位的己方部队，不检查其他格是否空闲，也不判断部队能否让位。
export function musterOccupants(state: State, side: Side, town: number) {
  if (state.winner) return []
  const batch = trainingQueue(state, side).find(m => m.at === town)
  if (!batch || state.minute < batch.until) return []
  const own = new Map(state.units.filter(u => u.side === side).map(u => [u.at, u]))
  return [town, ...neighbors(town, state.width, state.height)].flatMap(at => {
    const cell = state.cells[at]
    if (!cell || cell.sea || cell.terrain === 'river' || (cell.objective && cell.owner !== side)) return []
    const unit = own.get(at)
    return unit ? [unit] : []
  })
}
