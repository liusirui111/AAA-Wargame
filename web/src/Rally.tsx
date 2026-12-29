import { useEffect, useRef, useState } from 'react'
import { coords, grounds, kinds } from './common'
import { currentBatch, rallyOrder, sharedRallyCount, type Batch, type RallyDraft } from './map/rally'
import type { Command, Receipt } from './session'
import type { Side, State } from './types'
import './rally.css'

export function useRally(state: State, side: Side, receipt: Receipt | null, blocked: boolean,
  send: (cmd: Command) => void, notify: (message: string) => void, resetPreview: () => void) {
  const [draft, setDraft] = useState<RallyDraft | null>(null)
  const trigger = useRef<HTMLButtonElement | null>(null)
  const disabled = blocked || !!state.winner || receipt?.status === 'awaiting'
  const valid = !draft || currentBatch(state, side, draft.batch)
  useEffect(() => {
    if (!valid) {
      trigger.current = null
      setDraft(null)
      if (!state.winner) notify('城镇、批次或集结点已变更，已退出选择')
    }
  }, [valid, state.winner, notify])
  const label = (at: number) => {
    const cell = state.cells[at]
    return (cell.name || grounds[cell.terrain]) + ' ' + coords(at, state.width)
  }
  useEffect(() => {
    if (draft) return
    const button = trigger.current
    trigger.current = null
    // 仅在主动取消后恢复仍可用的原入口，保留玩家已移走的焦点。
    if (button?.isConnected && !button.disabled && button.getClientRects().length &&
        document.activeElement === document.body && !document.querySelector('dialog[open]')) {
      button.focus({ preventScroll: true })
    }
  }, [draft])
  function begin(batch: Batch, clear: boolean, button: HTMLButtonElement) {
    if (!disabled && currentBatch(state, side, batch)) {
      trigger.current = button
      resetPreview()
      setDraft({ batch: { ...batch }, clear, point: null })
    }
  }
  const cancel = () => setDraft(null)
  function pick(at: number, right: boolean) {
    if (right) cancel()
    else if (draft && !draft.clear) setDraft({ ...draft, point: at })
  }
  const order = draft && rallyOrder(state, side, draft)
  function confirm() {
    if (!disabled && order) {
      trigger.current = null
      send(order)
      cancel()
    }
  }
  const shared = sharedRallyCount(state, side, order)
  return { draft, disabled, begin, cancel, pick, label, confirm, order, receipt, shared }
}
export type RallyControl = ReturnType<typeof useRally>

export function RallyActions({ batch, rally }: { batch: Batch; rally: RallyControl }) {
  const { receipt, disabled, begin, label } = rally
  const order = receipt?.order
  const matching = order?.type === 'tactic' && (order.action === 'set-rally' || order.action === 'clear-rally') &&
    order.target === batch.at && order.trainingUntil === batch.until && order.expectedReadyAt === batch.readyAt &&
    (receipt?.status !== 'accepted' || order.rallyAt === batch.rallyAt)
  const assigned = batch.rallyAt !== undefined
  // 按住入口时若队友换了集结点或批次，松手不能直接沿用新批次。
  const batchKey = [batch.side, batch.at, batch.until, batch.readyAt, batch.rallyAt ?? -1].join(':')
  return <div key={batchKey} className="rally-actions" onKeyDown={e => { if (e.repeat && e.key === 'Enter') e.preventDefault() }}>
    {batch.rallyAt !== undefined && <span>本批集结 · {label(batch.rallyAt)}</span>}
    <button type="button" disabled={disabled} onClick={e => begin(batch, false, e.currentTarget)}>
      {assigned ? '修改集结点' : '设置集结点'}
    </button>
    {assigned && <button type="button" disabled={disabled} onClick={e => begin(batch, true, e.currentTarget)}>清除集结点</button>}
    {matching && receipt && <span role="status">{receipt.status === 'accepted' ? '本批集结指令已确认' : receipt.message}</span>}
  </div>
}

export function RallyBar({ rally }: { rally: RallyControl }) {
  if (!rally.draft) return null
  const { batch, clear, point } = rally.draft
  const { label, cancel, confirm, disabled, order } = rally
  return <section className="rally-bar" aria-label="本批集结点">
    <div role="status">
      <strong>{label(batch.at)} · 本批{kinds[batch.kind ?? 'infantry']}</strong>
      <span>{clear && batch.rallyAt !== undefined ? '清除集结点 · ' + label(batch.rallyAt)
        : point === null ? '点选地图预选集结点' : label(point) +
          (point === batch.rallyAt ? ' · 当前集结点' : order ? '' : ' · 不可通行')}</span>
      {rally.shared > 0 && <span className="rally-overlap">另有 {rally.shared} 批己方增援已选此集结点</span>}
      <small>{clear ? '清除后本批部署时原地待命。' : '部署后按普通行军规则出发。目标被占或无路时原地待命。'}右键或 Esc 取消。</small>
    </div>
    <button type="button" autoFocus onKeyDown={e => { if (e.repeat && e.key === 'Enter') e.preventDefault() }} onClick={cancel}>取消</button>
    <button type="button" disabled={!order || disabled} onClick={confirm}>{clear ? '确认清除' : '确认集结点'}</button>
  </section>
}
