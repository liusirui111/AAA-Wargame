import type { State, Unit } from './types'

// 奇数行向右偏半格。先转轴坐标固定方向，再逐格还原列号，避免左右越界绕到下一行。
export function passageExit(s: State, unit: Unit, target: number) {
  const row = (at: number) => Math.floor(at / s.width)
  const col = (at: number) => at % s.width - Math.floor(row(at) / 2)
  const dq = col(target) - col(unit.at)
  const dr = row(target) - row(unit.at)
  if (Math.max(Math.abs(dq), Math.abs(dr), Math.abs(dq + dr)) !== 1) return null
  const occupied = new Map(s.units.map(u => [u.at, u.side]))
  let q = col(target)
  let y = row(target)
  let count = 0
  while (y >= 0 && y < s.height) {
    const x = q + Math.floor(y / 2)
    if (x < 0 || x >= s.width) return null
    const at = y * s.width + x
    if (s.cells[at].terrain === 'river' || s.cells[at].sea) return null
    const side = occupied.get(at)
    if (!side) return count ? { at, count } : null
    if (side !== unit.side) return null
    count++
    q += dq
    y += dr
  }
  return null
}
