import { recentMarchStop } from './marchHistory.ts'
import { status } from './unitStatus.ts'
import { reinforcementQuote } from './reinforcementQuote.ts'
import type { State, Side, Unit } from '../types'

export const conditions = ['全部状态', '未编组', '独立待命', '交战', '行军', '低补给', '断供', '溃退', '溃退受困', '兵力≤35%', '手动接管', '自动炮击已关', '可补员', '近期停军']
export const rankings = ['默认顺序', '兵力最低', '士气最低', '补给最低']

export function independentIdle(u: Unit, assigned: boolean) {
  return !assigned && !u.routed && !u.fighting && !u.path?.length && !u.regroupUntil && !u.stance
}

export function unitList(units: Unit[], kind: string, condition: string, rank: string,
  owner: (id: string) => { manual?: string[] } | undefined, state: State, side: Side) {
  const stopped = new Map<string, number>()
  const result = units.filter(u => {
    if (kind && u.kind !== kind) return false
    switch (condition) {
      case '近期停军': {
        // 仅表示待命部队有近期停军记录，不推断原障碍是否仍在。
        if (u.side !== side || status(u, state.minute, 0) !== '待命') return false
        const event = recentMarchStop(state, u.id)
        if (!event) return false
        stopped.set(u.id, event.minute)
        return true
      }
      case '可补员': return !reinforcementQuote(state, side, u).error
      case '未编组': return !owner(u.id)
      case '独立待命': return independentIdle(u, !!owner(u.id))
      case '交战': return u.fighting
      case '行军': return !!u.path?.length && !u.routed
      case '低补给': return u.side === side && !u.cutOff && u.supply < 30
      case '断供': return u.cutOff
      case '溃退': return u.routed
      // 只看己方当前撤退路线。格号零是有效目的地，无路也可能只是城镇暂时被占用。
      case '溃退受困': return !state.winner && u.side === side && u.routed === true && !u.path?.length && u.routTo == null
      case '兵力≤35%': return u.hp <= 35
      case '手动接管': return owner(u.id)?.manual?.includes(u.id)
      case '自动炮击已关': return u.kind === 'artillery' && !u.autoBarrage
      default: return true
    }
  })
  const key = rank === '兵力最低' ? 'hp' : rank === '士气最低' ? 'morale' : rank === '补给最低' ? 'supply' : null
  if (!key && stopped.size) return result.sort((a, b) => stopped.get(b.id)! - stopped.get(a.id)!)
  return key ? result.sort((a, b) => a[key] - b[key]) : result
}
