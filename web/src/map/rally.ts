import type { Command } from '../session'
import type { Side, State } from '../types'

export type Batch = NonNullable<State['musters']>[number]
export type RallyDraft = { batch: Batch; clear: boolean; point: number | null }

// 只检查本方批次和公开地形。敌情、占位和实际路线留到部署时由服务端处理。
export function currentBatch(state: State, side: Side, batch: Batch) {
  const cell = state.cells[batch.at]
  return !state.winner && batch.side === side && batch.until > 0 &&
    Number.isSafeInteger(batch.readyAt) && batch.readyAt > 0 &&
    (batch.rallyAt === undefined || (Number.isSafeInteger(batch.rallyAt) && batch.rallyAt >= 0 && batch.rallyAt < state.cells.length)) &&
    cell?.terrain === 'town' && cell.objective && cell.owner === side &&
    (!state.commandNation || cell.nation === state.commandNation) &&
    state.musters?.some(m => m.side === side && m.at === batch.at && m.until === batch.until &&
      m.readyAt === batch.readyAt && m.rallyAt === batch.rallyAt)
}

export function rallyOrder(state: State, side: Side, draft: RallyDraft): Command | null {
  const { batch, clear, point } = draft
  if (!currentBatch(state, side, batch)) return null
  const target = batch.at
  const trainingUntil = batch.until
  // 两项均取自开始预选时的批次快照。未设置用负一，格号零是有效集结点。
  const expected = { expectedReadyAt: batch.readyAt, expectedRallyAt: batch.rallyAt ?? -1 }
  if (clear) return batch.rallyAt === undefined ? null :
    { type: 'tactic', unitId: 'town', action: 'clear-rally', target, trainingUntil, ...expected }
  if (point === null || !Number.isInteger(point) || point === batch.rallyAt) return null
  const cell = state.cells[point]
  if (!cell || cell.sea || cell.terrain === 'river') return null
  return { type: 'tactic', unitId: 'town', action: 'set-rally', target, trainingUntil, rallyAt: point, ...expected }
}

// 只比较已生效的己方训练记录。到期但仍在等待部署的批次也占用集结计划。
export function sharedRallyCount(state: State, side: Side, order: Command | null) {
  if (order?.type !== 'tactic' || order.action !== 'set-rally' || order.rallyAt === undefined) return 0
  return state.musters?.filter(m => m.side === side && m.at !== order.target &&
    m.rallyAt === order.rallyAt && currentBatch(state, side, m)).length ?? 0
}
