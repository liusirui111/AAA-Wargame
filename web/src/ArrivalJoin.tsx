import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Modal, coords, kinds } from './common'
import { defenseEstimate } from './map/defenseEstimate'
import { armyName } from './formation'
import type { Command, Receipt } from './session'
import type { Army, Room, Side, State, Unit } from './types'
import './arrival-join.css'

// 确认后提醒可能立即卸载，只在原指针落点短暂拦住连击，避免第二次按下选中下层部队。
function protectClick(x: number, y: number) {
  const shield = document.createElement('div')
  shield.setAttribute('aria-hidden', 'true')
  Object.assign(shield.style, {
    position: 'fixed', zIndex: '2147483647', width: '24px', height: '24px',
    left: (x - 12) + 'px', top: (y - 12) + 'px', touchAction: 'none',
  })
  shield.onpointerdown = event => {
    event.preventDefault()
    event.stopPropagation()
  }
  shield.onclick = event => event.stopPropagation()
  document.body.append(shield)
  window.setTimeout(() => shield.remove(), 500)
}

function preventRepeat(event: React.KeyboardEvent) {
  if (event.code === 'Space') event.stopPropagation()
  if (event.key === 'Enter' && event.repeat) event.preventDefault()
}

function mission(a: Army, state: State) {
  if (a.mode === 'idle') return '待命'
  const line = a.mode === 'attack' ? a.offensive : a.front
  const at = line?.[0]
  const target = at == null ? '' : ' · ' + (state.cells[at].name || coords(at, state.width))
  return (a.paused ? '已暂停 · ' : '') + (a.mode === 'attack' ? '进攻' : '固守') + target +
    (line && line.length > 1 ? ' 等 ' + line.length + ' 格' : '')
}

function RosterStrength({ army, state }: { army: Army; state: State }) {
  const members = new Set(army.members)
  const counts = { infantry: 0, cavalry: 0, artillery: 0 }
  for (const u of state.units) {
    if (u.side === army.side && members.has(u.id)) counts[u.kind]++
  }
  // 入编不接管其他成员。仅估算现行固守线，不把进攻线或后续阶段当作防线。
  const estimate = army.mode === 'defend' && army.front?.length
    ? defenseEstimate(state, army, army.front, true) : null
  return <small className="arrival-strength">
    <span>步兵 {counts.infantry} · 骑兵 {counts.cavalry} · 炮兵 {counts.artillery}</span>
    {estimate && <span data-gap={estimate.gap > 0}>可填线 {estimate.ready} 支 · 理论缺口 {estimate.gap} 格</span>}
  </small>
}

interface Props {
  rosterRevisions?: Room['rosterRevisions']
  state: State
  side: Side
  arrival: Unit
  blocked: boolean
  receipt: Receipt | null
  send: (cmd: Command) => void
}

export function ArrivalJoin({ rosterRevisions, state, side, arrival, blocked, receipt, send }: Props) {
  const armies = (state.armies ?? []).filter(a => a.side === side && a.members.length)
  if (!armies.length || state.winner || arrival.side !== side || arrival.hp <= 0 || arrival.routed ||
      arrival.stance === 'withdraw' || (arrival.regroupUntil ?? 0) > state.minute ||
      armies.some(a => a.members.includes(arrival.id))) return null

  // 提醒换人、已入编或失去指挥权时销毁原选择，不能将旧确认套到下一支增援。
  const order = receipt?.order
  const accepted = receipt?.status === 'accepted' && order?.type === 'army' &&
    order.action === 'join-free' && order.unitIds?.[0] === arrival.id
  return <JoinPicker key={arrival.id} rosterRevisions={rosterRevisions} arrival={arrival} state={state} armies={armies}
    blocked={blocked || receipt?.status === 'awaiting' || accepted} send={send} />
}

// 新协议只按军身份识别目标，扩编不取消选择。旧房间没有身份号时沿用成员核对。
function rosterKey(army: Army, revision?: number) {
  return JSON.stringify([army.id, revision ?? [...army.members].sort()])
}

function JoinPicker({ rosterRevisions, arrival, state, armies, blocked, send }: Pick<Props, 'rosterRevisions' | 'arrival' | 'state' | 'blocked' | 'send'> & {
  armies: Army[]
}) {
  const [open, setOpen] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const [scrollable, setScrollable] = useState(false)
  useEffect(() => {
    const group = list.current
    if (!open || !group) return
    const observer = new ResizeObserver(() => setScrollable(group.scrollHeight > group.clientHeight))
    observer.observe(group)
    for (const row of group.children) observer.observe(row)
    return () => observer.disconnect()
  }, [open, armies.map(a => a.id).join(',')])
  const trigger = useRef<HTMLButtonElement>(null)
  const submitted = useRef(false)
  useEffect(() => {
    if (!open) return
    const button = trigger.current!
    const locate = button.previousElementSibling
    submitted.current = false
    return () => {
      // 等原生弹窗关闭后再恢复焦点。提醒按部队编号挂载，换人时旧入口已脱离文档。
      queueMicrotask(() => {
        if (document.querySelector('dialog[open]') || document.activeElement !== document.body) return
        const next = !submitted.current && button.isConnected && !button.disabled ? button : locate
        if (next instanceof HTMLButtonElement && next.isConnected && !next.disabled && next.getClientRects().length) {
          next.focus({ preventScroll: true })
        }
      })
    }
  }, [open])
  // 允许保留手令的改道。若手令已结束，入编可能立即接管行军，须重新核对。
  const retained = !!(arrival.path?.length || arrival.waypoints?.length || arrival.stance)
  const [choice, setChoice] = useState<{ key: string; retained: boolean; army?: number; unit?: number } | null>(null)
  const identity = (army: Army) => rosterKey(army, rosterRevisions?.armyIdentities?.[army.id])
  const target = armies.find(a => identity(a) === choice?.key && (!choice.retained || retained))
  const [changed, setChanged] = useState(false)
  useEffect(() => {
    if (choice && (!target || blocked)) {
      setChanged(true)
      setChoice(null)
    }
  }, [choice, !!target, blocked])
  function select(army: Army) {
    // 选军时同时保存两份版本，不能在确认时借用队友改令后的新版本。
    const a = rosterRevisions?.armyIdentities?.[army.id]
    const u = rosterRevisions?.units[arrival.id]
    if (rosterRevisions?.armyIdentities && (a === undefined || u === undefined ||
        !Number.isSafeInteger(a) || !Number.isSafeInteger(u) || a < 1 || u < 1)) {
      setChanged(true)
      setChoice(null)
      return
    }
    setChanged(false)
    setChoice({ key: identity(army), retained, army: a, unit: u })
  }
  function close() {
    setChanged(false)
    setOpen(false)
    setChoice(null)
  }
  function join(event: React.MouseEvent<HTMLButtonElement>) {
    if (!open || !choice || !target || blocked || event.detail > 1) return
    // 服务端根据原版本判定是否可以保留最新手令和途经点。
    const expectedRoster = choice.army !== undefined && choice.unit !== undefined
      ? { army: choice.army, units: [choice.unit] } : undefined
    submitted.current = true
    if (event.detail === 1) protectClick(event.clientX, event.clientY)
    close()
    send({
      type: 'army', action: 'join-free', armyId: target.id, unitIds: [arrival.id],
      ...(expectedRoster && { expectedRoster }),
    })
  }
  return <>
    <button ref={trigger} className="arrival-join" onKeyDown={preventRepeat} disabled={blocked} aria-haspopup="dialog"
      onClick={() => setOpen(true)}>编入…</button>
    {open && createPortal(
      <Modal title="增援入编" close={close}>
        <div className="modal-body arrival-picker" onKeyDown={preventRepeat}>
          <strong>{arrival.name} · {kinds[arrival.kind]} · {coords(arrival.at, state.width)}</strong>
          {!!arrival.path?.length && <p>保留当前行军路线。有军团计划时，可选中该部队点「本部归队」。</p>}
          <div className="arrival-options">
            <div ref={list} role="group" aria-label="选择集团军">
              {armies.map(a => <button key={a.id} aria-pressed={a === target}
                onClick={() => select(a)}>
                <b>{armyName(a.id)} · {a.members.length} 支</b>
                <span>{mission(a, state)}</span>
                <RosterStrength army={a} state={state} />
              </button>)}
            </div>
            {scrollable && <span className="arrival-scroll-hint">↕ 可滚动</span>}
          </div>
          {armies.some(a => a.mode === 'defend') &&
            <small className="arrival-gap-note">按入编前可用步骑估算固守缺口，炮兵和手操部队不计入。</small>}
          {changed && <small role="status">编制或手令已变化，请重新选择集团军</small>}
          <footer>
            <button onClick={close}>取消</button>
            {/* 改选后替换确认按钮，旧指针抬起不能确认新军。 */}
            <button key={choice?.key} className="primary" disabled={!target || blocked}
              onClick={join}>确认编入</button>
          </footer>
        </div>
      </Modal>, document.body)}
  </>
}
