import type { Cell, Side, State, Unit } from '../types'

export function controlledTown(cell: Cell | undefined, side: Side) {
  return cell?.terrain === 'town' && !!cell.objective && cell.owner === side
}

function unavailability(
  state: State,
  side: Side,
  unit: Unit,
  regroup: number,
  funds: number | undefined,
) {
  if (unit.side !== side) return '仅可为己方部队补员'
  if (state.winner) return '战役已经结束'
  if (unit.hp <= 0) return '该部队已失去全部兵力'
  if (unit.routed) return '溃退中，须到城完成重整'
  if (regroup > 0) return '重整结束后可补员'
  if (unit.fighting) return '交战中，须先脱离战斗'
  if (unit.path?.length || unit.progress !== 0 || unit.stance === 'withdraw') return '请停止行军后再补员'
  if (unit.stance === 'barrage') return '请等炮击结束后再补员'
  if (!controlledTown(state.cells[unit.at], side)) return '须驻在己方控制的城镇据点'
  if (unit.hp >= 100) return '兵力已满'
  if (funds === undefined) return '尚未收到本方军费'
  if (funds === 0) return '军费不足'
  return ''
}

export function reinforcementQuote(state: State, side: Side, unit: Unit, input: string | null = null) {
  const funds = state.funds?.[side]
  const missing = Math.max(0, 100 - unit.hp)
  const maximum = Math.min(missing, funds ?? 0)
  const regroup = (unit.regroupUntil ?? 0) - state.minute
  const blocked = unavailability(state, side, unit, regroup, funds)
  // 只有未指定数量时才使用最大值，清空手填框不能恢复大额消费。
  const amount = input === null ? maximum : /^[0-9]+$/.test(input) ? Number(input) : 0
  const error = blocked || (amount < 1 ? '请输入正整数' : amount > maximum ? '最多可补 ' + maximum : '')
  return { blocked, maximum, missing, error, amount: error ? 0 : amount }
}
