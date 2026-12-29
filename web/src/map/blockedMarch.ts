import type { Side, State } from '../types'
import { marchLanding } from '../march.ts'

// 仅按本次快照判断。友军后有落脚空格时允许借道，历史战报不能证明现在仍受阻。
export function blockedMarch(state: State, side: Side) {
  if (state.winner) return []
  // 遭远炮攻击也会标交战，不能据此排除。只检查当前段，不提前判断远端占位。
  const known = state.units.filter(u => u.side === side || state.visible?.[u.at])
  const occupied = new Map(known.map(u => [u.at, u]))
  return known.filter(u => {
    if (u.side !== side || !u.path?.length || u.routed ||
        u.stance === 'withdraw' || (u.regroupUntil ?? 0) > state.minute) return false
    const next = occupied.get(u.path[0])
    if (next && next.side !== side) return true
    if (!next) return false
    const landing = marchLanding(u, known)
    return landing !== undefined && landing.at === undefined
  })
}
