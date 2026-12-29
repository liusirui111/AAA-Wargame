import type { Army, Unit } from '../types'

// 以编制顺序轮巡，每帧重新核对本军在场成员。已归队的当前成员仍可作为起点。
export function manualPatrol(army: Army, own: Unit[], after?: string) {
  const manual = new Set(army.manual)
  const units = new Map(own.filter(u => u.side === army.side && manual.has(u.id)).map(u => [u.id, u]))
  const start = after === undefined ? 0 : army.members.indexOf(after) + 1
  let next: Unit | undefined
  let count = 0
  for (let i = 0; i < army.members.length; i++) {
    const id = army.members[(start + i) % army.members.length]
    const unit = units.get(id)
    if (!unit) continue
    next ??= unit
    count++
    units.delete(id)
  }
  return next && { count, next }
}
