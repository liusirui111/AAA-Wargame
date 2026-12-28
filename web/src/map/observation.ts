import type { MapProps, Scenario, State, Unit } from '../types'

export function battleState(props: MapProps): State | null {
  if (props.editing || !('minute' in props.scenario)) return null
  return props.scenario as State
}

export function observation(props: MapProps) {
  const state = battleState(props)
  const visible = state && !state.winner ? state.visible : undefined
  const units = props.scenario.units.filter(u => !visible || u.side === props.side || visible[u.at])
  const contacts = visible && state?.contacts ? state.contacts.filter(contact =>
    !visible[contact.at] && state.minute - contact.minute < 60 && !units.some(u => u.at === contact.at)
  ) : []
  return { state, visible, units, contacts }
}

// 奇数行右移的格号先换成轴坐标，与引擎使用同一套距离。
export function distance(a: number, b: number, cols: number) {
  const rowA = Math.floor(a / cols), rowB = Math.floor(b / cols)
  const dq = a % cols - Math.floor(rowA / 2) - b % cols + Math.floor(rowB / 2)
  const dr = rowA - rowB
  return Math.max(Math.abs(dq), Math.abs(dr), Math.abs(dq + dr))
}

export function sight(unit: Unit, s: State) {
  const base = { infantry: 2, cavalry: 3, artillery: 1 }[unit.kind]
  const scout = unit.kind === 'cavalry' && unit.stance === 'scout' && s.minute < unit.until!
  return base + Number(s.cells[unit.at].terrain === 'hill') + (scout ? 2 : 0)
}

export function observedBy(unit: Unit, state: State, at: number) {
  const terrain = state.cells[at].terrain
  const cover = terrain === 'forest' || terrain === 'trench'
  return distance(unit.at, at, state.width) <= Math.max(1, sight(unit, state) - Number(cover))
}

// 只提示从当前阵营视图可以确定的限制，雾内不推断占用，也不模拟寻路。
export function targetAllowed(mode: MapProps['aimMode'], unit: Unit, s: Scenario, known: Unit[], at: number) {
  const d = distance(unit.at, at, s.width)
  if (mode === 'barrage') return unit.kind === 'artillery' && d >= 2 && d <= 4 && !known.some(u => u.at === at && u.side === unit.side)
  if (s.cells[at].terrain === 'river' || !d) return false
  if (mode === 'withdraw') return d === 1 && !known.some(u => u.at === at)
  return !known.some(u => u.at === at && u.side === unit.side)
}
