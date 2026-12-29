import type { Side, State } from '../types'
import { sectorsOfFire, type CombatPin } from './combatSites.ts'

// 只按本方实时射击记录归组。旧气泡可能在相机下一帧才移除，不能沿用上一帧的警示。
export function combatWarnings(s: State, side: Side, pins: CombatPin[]) {
  const warnings = new Map<number, number>()
  if (s.winner || !s.battles?.length) return warnings
  const active = new Set(pins.filter(p => p.kind === 'active').map(p => p.at))
  if (!active.size) return warnings
  for (const [at, group] of sectorsOfFire(s, side)) {
    if (!active.has(at)) continue
    const lowest = Math.min(...group.map(({ unit }) => 100 - (unit.disruption ?? 0)))
    if (lowest <= 40) warnings.set(at, lowest)
  }
  return warnings
}
