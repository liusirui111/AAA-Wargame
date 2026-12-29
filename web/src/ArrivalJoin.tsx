import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Modal, coords, kinds } from './common'
import { armyName } from './formation'
import type { Command, Receipt } from './session'
import type { Army, Side, State, Unit } from './types'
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

interface Props {
  state: State
  side: Side
  arrival: Unit
  blocked: boolean
  receipt: Receipt | null
  send: (cmd: Command) => void
}

export function ArrivalJoin({ state, side, arrival, blocked, receipt, send }: Props) {
  const armies = (state.armies ?? []).filter(a => a.side === side && a.members.length)
  if (!armies.length || state.winner || arrival.side !== side || arrival.hp <= 0 || arrival.routed ||
      arrival.stance === 'withdraw' || (arrival.regroupUntil ?? 0) > state.minute ||
      armies.some(a => a.members.includes(arrival.id))) return null

  // 提醒换人、已入编或失去指挥权时销毁原选择，不能将旧确认套到下一支增援。
  const order = receipt?.order
  const accepted = receipt?.status === 'accepted' && order?.type === 'army' &&
    order.action === 'join-free' && order.unitIds?.[0] === arrival.id
  return <JoinPicker key={arrival.id} arrival={arrival} state={state} armies={armies}
    blocked={blocked || receipt?.status === 'awaiting' || accepted} send={send} />
}

// 集团军编号可复用，成员顺序变化不影响身份，人员变更则要求重选。
function rosterKey(army: Army) {
  return JSON.stringify([army.id, [...army.members].sort()])
}

function JoinPicker({ arrival, state, armies, blocked, send }: Pick<Props, 'arrival' | 'state' | 'blocked' | 'send'> & {
  armies: Army[]
}) {
  const [open, setOpen] = useState(false)
  const [choice, setChoice] = useState<string | null>(null)
  const target = armies.find(a => rosterKey(a) === choice)
  useEffect(() => {
    if (!target || blocked) setChoice(null)
  }, [!!target, blocked])
  function close() {
    setOpen(false)
    setChoice(null)
  }
  function join(event: React.MouseEvent<HTMLButtonElement>) {
    if (!open || !target || blocked || event.detail > 1) return
    if (event.detail === 1) protectClick(event.clientX, event.clientY)
    close()
    send({ type: 'army', action: 'join-free', armyId: target.id, unitIds: [arrival.id] })
  }
  return <>
    <button className="arrival-join" onKeyDown={preventRepeat} disabled={blocked} aria-haspopup="dialog"
      onClick={() => setOpen(true)}>编入…</button>
    {open && createPortal(
      <Modal title="增援入编" close={close}>
        <div className="modal-body arrival-picker" onKeyDown={preventRepeat}>
          <strong>{arrival.name} · {kinds[arrival.kind]} · {coords(arrival.at, state.width)}</strong>
          {!!arrival.path?.length && <p>保留当前行军路线。有军团计划时，可选中该部队点「本部归队」。</p>}
          <div role="group" aria-label="选择集团军">
            {armies.map(a => <button key={a.id} aria-pressed={a === target}
              onClick={() => setChoice(rosterKey(a))}>
              <b>{armyName(a.id)} · {a.members.length} 支</b>
              <span>{mission(a, state)}</span>
            </button>)}
          </div>
          <footer>
            <button onClick={close}>取消</button>
            <button className="primary" disabled={!target || blocked}
              onClick={join}>确认编入</button>
          </footer>
        </div>
      </Modal>, document.body)}
  </>
}
