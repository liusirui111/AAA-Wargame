import { neighbors } from './geometry.ts'
import type { Army, State, Unit } from '../types'

export type DefenseGap = {
  at: number
  kind: '未分配' | '无人赴援' | '已分配未抵达' | '友军代守'
  assigned?: string
  guard?: string
  adjacentEnemy?: true
}

// 缺口按本军实际驻守统计。阵位只表示分配意图，不能据此判断部队已出发。
export function defenseGaps(state: State, army: Army): DefenseGap[] {
  return defensePatrol(state, army).gaps
}

export function defensePatrol(state: State, army: Army) {
  const relief = new Map<number, { unit: Unit; inbound: boolean; waiting: boolean }[]>()
  if (army.mode !== 'defend') return { gaps: [], relief }
  const members = new Set(army.members)
  const held = new Set<number>()
  const guards = new Map<number, string>()
  const assigned = new Map<number, string>()
  const inbound = new Set<number>()
  // 被炮火瞄准也会标记交战。只有本部有直射目标时，才按交火停步处理。
  const firing = new Set(state.battles?.map(battle => battle.unitId))
  for (const u of state.units) {
    if (u.side !== army.side || u.routed || u.kind === 'artillery') continue
    if (!members.has(u.id)) {
      guards.set(u.at, u.name)
      continue
    }
    held.add(u.at)
    const target = army.targets?.[u.id]
    if (target === undefined || army.manual?.includes(u.id)) continue
    // 只认当前路线的终点。经过防线、排在后续站点或原目标尚未清除，都不算正在赴援。
    const marching = !army.paused && !firing.has(u.id) && !u.stance && !u.regroupUntil && u.path?.at(-1) === target
    // 定位与缺口分类共用当前快照，重名部队也按各自的编号和位置区分。
    const group = relief.get(target) ?? []
    // 前队刚让开时，后队本段耗时已付清但尚未落脚。仅占位仍可接近，不据此推断等待。
    group.push({ unit: u, inbound: marching, waiting: marching && u.progress === 1 })
    relief.set(target, group)
    if (marching) {
      inbound.add(target)
      assigned.set(target, u.name)
    } else if (!assigned.has(target)) assigned.set(target, u.name)
  }
  const open: DefenseGap[] = [], pending: DefenseGap[] = [], covered: DefenseGap[] = []
  for (const at of new Set(army.front)) {
    const cell = state.cells[at]
    if (cell.terrain === 'river' || cell.sea || held.has(at)) continue
    const name = assigned.get(at)
    // 友军代守不抵扣缺口。即使本军也已分配目标，同一格仍只轮巡一次。
    if (guards.has(at)) covered.push({ at, kind: '友军代守', guard: guards.get(at), assigned: name })
    else if (inbound.has(at)) pending.push({ at, kind: '已分配未抵达', assigned: name })
    else if (assigned.has(at)) open.push({ at, kind: '无人赴援', assigned: name })
    else open.push({ at, kind: '未分配' })
  }
  const gaps = [...open, ...pending, ...covered]
  // 分类定序后只标当前目视的六邻格敌军，不使用历史目击或终局解密信息。
  if (gaps.length && !state.winner && state.visible) {
    const enemies = new Set(state.units.filter(u => u.side !== army.side && state.visible?.[u.at]).map(u => u.at))
    if (enemies.size) {
      for (const gap of gaps) {
        if (neighbors(gap.at, state.width, state.height).some(at => enemies.has(at))) gap.adjacentEnemy = true
      }
    }
  }
  return { gaps, relief }
}

export function nextGap(gaps: DefenseGap[], lastAt?: number) {
  if (!gaps.length) return
  const last = gaps.findIndex(gap => gap.at === lastAt)
  return gaps[(last + 1) % gaps.length]
}
