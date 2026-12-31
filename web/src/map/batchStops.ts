import type { State, Side, Unit } from '../types'

export function batchRows(state: State, side: Side, group: Unit[], march = false) {
  const assigned = new Set(state.armies?.filter(a => a.side === side).flatMap(a => a.members))
  return group.filter(u => u.side === side).map(u => ({
    u,
    reason: assigned.has(u.id) ? '已有编制'
      : u.routed ? '溃退中'
      : (u.regroupUntil ?? 0) > state.minute ? '重整中'
      : u.fighting ? '交战中'
      : u.stance ? '执行战术中'
      : march ? ''
      : !u.path?.length ? '没有行军路线'
      : (u.waypoints?.length ?? 0) >= 6 ? '已满六站' : '',
  }))
}

// 同格进度变化不影响预览，过格、改线、改队列和资格变化均需重算。
export function routeKey(rows: ReturnType<typeof batchRows>) {
  return JSON.stringify(rows.filter(r => !r.reason).map(({u}) => [u.id, u.at, u.path, u.waypoints ?? []]))
}
