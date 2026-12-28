import { ChevronDown, Coins, ShieldPlus } from 'lucide-react'
import { coords } from './common'
import type { Receipt } from './session'
import type { Cell, Side, State, Unit } from './types'
import './reinforcement.css'

function controlledTown(cell: Cell | undefined, side: Side) {
  return cell?.terrain === 'town' && !!cell.objective && cell.owner === side
}

function unavailability(
  state: State,
  side: Side,
  unit: Unit,
  regroup: number,
  funds: number | undefined,
) {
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

function retreatStatus(state: State, unit: Unit) {
  if (unit.routTo === undefined) return '溃退 · 等待撤往己方城市'
  const destination = state.cells[unit.routTo]?.name || '城镇 ' + coords(unit.routTo, state.width)
  const legs = unit.path?.length ?? 0
  const segment = Math.round(unit.progress * 100)
  return legs > 0
    ? '溃退 → ' + destination + ' · 余 ' + legs + ' 格 · 本格 ' + segment + '%'
    : '溃退 → ' + destination + ' · 等待通行'
}

export function Reinforcement({
  state,
  side,
  unit,
  receipt,
  offline = false,
  reinforce,
}: {
  state: State
  side: Side
  unit: Unit | null | undefined
  receipt: Receipt | null
  offline?: boolean
  reinforce: (unitId: string, amount: number) => void
}) {
  if (!unit || unit.side !== side) return null

  const organization = 100 - (unit.disruption ?? 0)
  const hp = unit.hp
  const strengthFactor = hp < 25 ? ((100 + hp) * hp) / 50 : (100 + hp) / 2
  const regroup = (unit.regroupUntil ?? 0) - state.minute
  const funds = state.funds?.[side]
  const income = state.cells.filter((cell) => controlledTown(cell, side)).length * 5
  const missing = Math.max(0, 100 - unit.hp)
  const amount = Math.min(missing, funds ?? 0)
  const blocked = unavailability(state, side, unit, regroup, funds)
  const order = receipt?.order
  const matchingOrder = order?.type === 'tactic' && order.action === 'reinforce' && order.unitId === unit.id
    ? order
    : null
  const ownReceipt = matchingOrder ? receipt : null
  const pending = receipt?.status === 'awaiting'
  const retreat = unit.routed
    ? retreatStatus(state, unit)
    : regroup > 0
      ? '城内重整 · 余 ' + regroup + ' 分钟'
      : ''
  const notice = offline
    ? '连接中断，重连后可补员'
    : pending
      ? ownReceipt ? '补员请求已发送，等待回执' : '其他命令正在等待回执'
      : blocked
  const result = ownReceipt?.status === 'accepted' && matchingOrder
    ? '补员已确认 · +' + matchingOrder.target + ' 兵力'
    : ownReceipt?.status === 'rejected'
      ? ownReceipt.message
      : ''

  return (
    <details className="reinforcement" key={unit.id}>
      <summary>
        <ShieldPlus size={14} aria-hidden="true" />
        <b>补员</b>
        <span className="reinforcement-stat">兵力 <b>{unit.hp}</b></span>
        <span className="reinforcement-stat">组织 <b>{organization}</b></span>
        <span className="reinforcement-stat" title="兵力对基础火力的取整前理论系数">
          兵力系数 <b>{strengthFactor}%</b>
        </span>
        <ChevronDown className="reinforcement-chevron" size={13} aria-hidden="true" />
        {retreat && <span className="reinforcement-retreat">{retreat} · 停火</span>}
      </summary>
      <div className="reinforcement-body">
        <p className="reinforcement-factor-note">兵力系数为取整前理论值，实际伤害由战斗结算。</p>
        <div className="reinforcement-funds">
          <span><Coins size={13} aria-hidden="true" /> 军费 <b>{funds ?? '—'}</b></span>
          <span title="按当前占领的城镇据点估算">每战场小时 +{income}</span>
        </div>
        {amount > 0 && !blocked && (
          <div className="reinforcement-quote">
            <span>兵力 {unit.hp} → {unit.hp + amount} · 费用 {amount}</span>
            <button
              type="button"
              disabled={pending || offline}
              onClick={() => reinforce(unit.id, amount)}
            >
              {amount === missing ? '补满 +' : '补员 +'}{amount}
            </button>
          </div>
        )}
        {(notice || result) && (
          <div className="reinforcement-feedback" role="status">
            {notice && <span>{notice}</span>}
            {result && <span data-rejected={ownReceipt?.status === 'rejected'}>{result}</span>}
          </div>
        )}
      </div>
    </details>
  )
}
