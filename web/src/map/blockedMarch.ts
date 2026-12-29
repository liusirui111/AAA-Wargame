import type { Side, State, Unit } from '../types'
import { marchLanding } from '../march.ts'

// 仅按本次快照判断。友军后有落脚空格时允许借道，历史战报不能证明现在仍受阻。
export function blockedMarch(state: State, side: Side) {
  return [...marchBlockers(state, side).keys()]
}

export function marchBlockers(state: State, side: Side) {
  const blockers = new Map<Unit, 'friendly' | 'enemy'>()
  if (state.winner) return blockers
  // 遭远炮攻击也会标交战，不能据此排除。只检查当前段，不提前判断远端占位。
  const known = state.units.filter(u => u.side === side || state.visible?.[u.at] === true)
  const occupied = new Map(known.map(u => [u.at, u]))
  for (const u of known) {
    if (u.side !== side || !u.path?.length || u.routed ||
        u.stance === 'withdraw' || (u.regroupUntil ?? 0) > state.minute) continue
    if (!occupied.has(u.path[0])) continue
    // 只查连续友军之后的第一格。若全段都是友军，末格仍是友军占位。
    const via = marchLanding(u, known)?.count ?? 0
    const blocker = occupied.get(u.path[Math.min(via, u.path.length - 1)])
    if (blocker) blockers.set(u, blocker.side === side ? 'friendly' : 'enemy')
  }
  return blockers
}
