import { useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronRight } from 'lucide-react'
import { seatNoteLimit } from './roomTickets'
import { Modal } from './common'
import { factionFor } from './victory'
import type { useRoom } from './session'
import './saved-rooms.css'

type Props = { seats: ReturnType<typeof useRoom>['saved']; busy: boolean }
const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
})

export default function SavedRooms({ seats, busy }: Props) {
  const [open, setOpen] = useState(false)
  return <>
    <button type="button" className="seat-list-open" disabled={busy} aria-haspopup="dialog"
      onClick={() => setOpen(true)}>战局 {seats.length}</button>
    {open && createPortal(
      <Modal title="保留的战局" close={() => setOpen(false)}>
        <div className="seat-list">
          <p>按本机最近记录排序。无人在线的房间保留 7 天，进度以重连后为准。本机备注最多 {seatNoteLimit} 字，留空保存即可清除。</p>
          {/* 其他标签页可能重排列表，行内席位改变时撤销尚未松开的按键或点击。 */}
          {seats.map((seat, index) => (
            <SeatRow key={seat.rowKey} seat={seat} position={index} busy={busy} close={() => setOpen(false)} />
          ))}
        </div>
      </Modal>, document.body,
    )}
  </>
}

type Row = Props['seats'][number]

function SeatRow({ seat, position, busy, close }: { seat: Row; position: number; busy: boolean; close: () => void }) {
  // 草稿携带开始编辑时的原记录，跨标签页覆盖备注后拒绝旧草稿。
  const [draft, setDraft] = useState<{ text: string; save: Row['saveNote'] } | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  return <div className="seat-row">
    <button key={position} type="button" disabled={busy || !!seat.blocked}
      onClick={() => { close(); seat.resume() }}>
      <span>
        <small><b>{seat.solo ? '单人推演' : '多人联机'}</b>
          {seat.updated > 0 && <time>{dateFormat.format(seat.updated)}</time>}</small>
        <strong>{seat.name ?? '上次保留的战局'}</strong>
        {seat.note && <b className="seat-note">{seat.note}</b>}
        {seat.side && <span>{seat.commander} · {factionFor(seat)[seat.side]} · 第 {seat.minute} 分钟</span>}
        {seat.blocked && <span>{seat.blocked}</span>}
      </span>
      {!seat.blocked && <ChevronRight size={17} aria-hidden="true" />}
    </button>
    {draft ? (
      <form className="seat-editor" onSubmit={async e => {
        e.preventDefault()
        if (busy || saving) return
        setSaving(true)
        try {
          // 支持浏览器锁时让各标签页依次提交，保存时仍核对原席位和备注版本。
          const commit = () => draft.save(draft.text)
          const reason = navigator.locks ? await navigator.locks.request('front1914.notes', commit) : commit()
          setError(reason)
          if (!reason) setDraft(null)
        } catch {
          setError('备注未保存，请重试。')
        } finally {
          setSaving(false)
        }
      }}>
        <input disabled={saving} aria-label="本机备注" autoFocus autoComplete="off" maxLength={seatNoteLimit}
          placeholder="输入本机备注" value={draft.text}
          onChange={e => setDraft({ ...draft, text: e.target.value })} />
        <button type="submit" disabled={busy || saving}>保存</button>
        <button type="button" disabled={saving} onClick={() => setDraft(null)}>取消</button>
        {error && <small role="alert">{error}</small>}
      </form>
    ) : (
      <button type="button" className="seat-edit" disabled={busy} onClick={() => {
        setError('')
        setDraft({ text: seat.note ?? '', save: seat.saveNote })
      }}>{seat.note ? '修改备注' : '本机备注'}</button>
    )}
  </div>
}
