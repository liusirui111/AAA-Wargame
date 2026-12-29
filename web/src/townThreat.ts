import { useLayoutEffect, useState } from 'react'
import type { State, Side } from './types'
import { objectiveDefense } from './map/objectiveDefense'

// 沿用参谋处的驻军和视野判定。只记城镇格号，不保存敌军或旧目击。
export function useTownThreat(state: State, side: Side, blocked: boolean) {
  const [dismissed, setDismissed] = useState<number[]>([])
  const active: number[] = []
  if (!state.winner) {
    const defense = objectiveDefense(state, side)
    state.cells.forEach((cell, at) => {
      if (cell.terrain !== 'town' || !cell.objective || cell.owner !== side) return
      const info = defense(at)
      if (info?.empty && info.adjacent) active.push(at)
    })
  }
  // 即使敌情条正在占用位置，也要及时解除已经消失的威胁。
  const live = dismissed.filter(at => active.includes(at))
  useLayoutEffect(() => {
    if (live.length !== dismissed.length) setDismissed(live)
  }, [live, dismissed])
  const pending = active.filter(at => !live.includes(at))
  const at = pending[0]
  const key = pending.join(',')
  useLayoutEffect(() => {
    if (blocked || !key) return
    const timer = window.setTimeout(() => setDismissed(previous => previous.concat(key.split(',').map(Number))), 8500)
    return () => window.clearTimeout(timer)
  }, [blocked, key])
  if (blocked || !pending.length) return null
  return {
    at, key, count: pending.length,
    next: () => setDismissed([...live, at]),
    close: () => setDismissed(active),
  }
}
