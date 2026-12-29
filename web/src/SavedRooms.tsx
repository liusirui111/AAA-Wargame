import { useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronRight } from 'lucide-react'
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
          <p>按本机最近记录排序。无人在线的房间保留 7 天，进度以重连后为准。</p>
          {/* 其他标签页可能重排列表，行内席位改变时撤销尚未松开的按键或点击。 */}
          {seats.map((seat, i) => (
            <button type="button" key={i + ':' + seat.storageKey} disabled={busy || !!seat.blocked} onClick={() => { setOpen(false); seat.resume() }}>
              <span>
                <small><b>{seat.solo ? '单人推演' : '多人联机'}</b>
                  {seat.updated > 0 && <time>{dateFormat.format(seat.updated)}</time>}</small>
                <strong>{seat.name ?? '上次保留的战局'}</strong>
                {seat.side && <span>{seat.commander} · {factionFor(seat)[seat.side]} · 第 {seat.minute} 分钟</span>}
                {seat.blocked && <span>{seat.blocked}</span>}
              </span>
              {!seat.blocked && <ChevronRight size={17} aria-hidden="true" />}
            </button>
          ))}
        </div>
      </Modal>, document.body,
    )}
  </>
}
