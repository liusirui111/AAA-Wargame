import type { Army, ArmyOrder } from '../types'

// 与引擎当前线一致。进攻时不能把留存的防线当作当前线。
export function stageOrder(army: Army, action: 'next-stage' | 'undo-stage'): ArmyOrder | null {
  const { mode, queue } = army
  const line = mode === 'attack' ? army.offensive : army.front
  if (mode === 'idle' || !line?.length || !queue?.length) return null
  return {
    type: 'army', armyId: army.id, action,
    expectedPlan: {
      mode, line: [...line],
      queue: queue.map(stage => ({ mode: stage.mode, line: [...stage.line] })),
    },
  }
}
