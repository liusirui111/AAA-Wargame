import type { Army, State } from '../types'

// 只估算一格一支的兵力需求。友军当前占位不抵扣本军缺口，也不代替引擎寻路。
export function defenseEstimate(s: State, army: Army, line: number[], append: boolean) {
  const front = new Set(line.filter(at => {
    const cell = s.cells[at]
    return cell && !cell.sea && cell.terrain !== 'river'
  }))
  const members = new Set(army.members)
  const manual = new Set(army.manual)
  const occupied = new Set<number>()
  let ready = 0
  let busy = 0
  let manualTroops = 0
  for (const u of s.units) {
    if (u.side !== army.side) continue
    if (front.has(u.at)) occupied.add(u.at)
    if (!members.has(u.id) || u.routed || u.kind === 'artillery') continue
    if (u.fighting || u.stance === 'withdraw' || (u.regroupUntil ?? 0) > s.minute) {
      busy++
      continue
    }
    if (manual.has(u.id)) {
      manualTroops++
      if (append) continue
    }
    ready++
  }
  return { front: front.size, ready, gap: Math.max(0, front.size - ready), occupied: occupied.size, busy, manualTroops }
}
