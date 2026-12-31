import type { Side, State } from '../types'
import { sectorsOfFire } from './combatSites.ts'

// 比较本轮瞄准同一格的本方兵力和目视兵力档。不能把兵力比当作胜率。
export function localBalance(s: State, side: Side) {
  const result = new Map<number, { own: number; low: number; high: number; label: string; tone: 'more' | 'less' | 'close' }>()
  for (const [at, shots] of sectorsOfFire(s, side)) {
    const enemy = s.units.find(u => u.at === at && u.side !== side)
    if (!enemy || !s.visible?.[at] || s.winner) continue
    const high = Math.ceil(enemy.hp / 25) * 25
    const low = high - 24
    const unique = new Map(shots.map(({unit}) => [unit.id, unit.hp]))
    const own = [...unique.values()].reduce((total, hp) => total + hp, 0)
    const tone = own > high ? 'more' : own < low ? 'less' : 'close'
    result.set(at, { own, low, high, tone,
      label: tone === 'more' ? '我方兵力较多' : tone === 'less' ? '我方兵力较少' : '兵力难判' })
  }
  return result
}
