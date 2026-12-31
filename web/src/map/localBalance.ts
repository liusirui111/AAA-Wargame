import type { Side, State } from '../types'
import { sectorsOfFire } from './combatSites.ts'

const readings = {
  more: { mark: '优', label: '兵力优势' },
  close: { mark: '≈', label: '僵持难判' },
  less: { mark: '劣', label: '兵力劣势' },
}

type Balance = {
  own: number; low: number; high: number; count: number
  tone: keyof typeof readings; mark: string; label: string
}

// 比较本轮瞄准同一格的本方兵力和目视兵力档。不能把兵力比当作胜率。
export function localBalance(s: State, side: Side, sectors = sectorsOfFire(s, side)) {
  const result = new Map<number, Balance>()
  for (const [at, shots] of sectors) {
    const enemy = s.units.find(u => u.at === at && u.side !== side)
    if (!enemy || !s.visible?.[at] || s.winner) continue
    const high = Math.ceil(enemy.hp / 25) * 25
    const low = high - 24
    const unique = new Map(shots.map(({unit}) => [unit.id, unit.hp]))
    const own = [...unique.values()].reduce((total, hp) => total + hp, 0)
    const tone = own > high ? 'more' : own < low ? 'less' : 'close'
    result.set(at, { own, low, high, tone, count: unique.size, ...readings[tone] })
  }
  return result
}

export function balanceReason({ own, low, high, tone }: Balance) {
  if (tone === 'more') return '即使按敌军上限算，我方也多 ' + (own - high) + ' 点兵力。'
  if (tone === 'less') return '即使按敌军下限算，我方也少 ' + (low - own) + ' 点兵力。'
  return '我方兵力落在敌军估计范围内，暂时看不出谁占优。'
}
