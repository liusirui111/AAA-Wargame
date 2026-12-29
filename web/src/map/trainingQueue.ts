import type { Side, State } from '../types'

// 部署成功才会清零训练截止时间。冷却结束不代表已经找到部署位置。
export function trainingQueue(state: Pick<State, 'cells' | 'musters'>, side: Side) {
  return (state.musters ?? []).filter(record => {
    if (record.side !== side || record.until <= 0) return false
    const cell = state.cells[record.at]
    return cell.objective && cell.terrain === 'town' && cell.owner === side
  }).sort((a, b) => a.until - b.until || a.at - b.at)
}
