import type { State, Unit } from './types'

// 奇数行向右偏半格。先转轴坐标固定方向，再逐格还原列号，避免左右越界绕到下一行。
export function inspectPassage(s: State, unit: Unit, target: number) {
  const row = (at: number) => Math.floor(at / s.width)
  const col = (at: number) => at % s.width - Math.floor(row(at) / 2)
  const dq = col(target) - col(unit.at)
  const dr = row(target) - row(unit.at)
  if (Math.max(Math.abs(dq), Math.abs(dr), Math.abs(dq + dr)) !== 1) return '请点相邻友军'
  const occupied = new Map(s.units.filter(u => u.side === unit.side || s.visible?.[u.at] !== false).map(u => [u.at, u.side]))
  let q = col(target)
  let y = row(target)
  let count = 0
  while (y >= 0 && y < s.height) {
    const x = q + Math.floor(y / 2)
    if (x < 0 || x >= s.width) break
    const at = y * s.width + x
    if (s.cells[at].sea) return '前方无落脚空格，海面不可通行'
    if (s.cells[at].terrain === 'river') return '前方无落脚空格，河面阻断，请改走桥梁'
    const side = occupied.get(at)
    if (!side) return count ? { at, count } : '友军已离开，请重新选择落脚格'
    if (side !== unit.side) return '前方无落脚空格，敌军占据出口，请改道'
    count++
    q += dq
    y += dr
  }
  return '前方无落脚空格，已到地图边界'
}

export function passageExit(s: State, unit: Unit, target: number) {
  const result = inspectPassage(s, unit, target)
  return typeof result === 'string' ? null : result
}
