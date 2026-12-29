import { useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { Bookmark, X } from 'lucide-react'
import { coords } from './common'
import { pick } from './map/geometry'
import type { CameraControls } from './map/MapView'
import './viewpoints.css'

type Position = NonNullable<ReturnType<CameraControls['viewpoint']>>
type Props = { camera: RefObject<CameraControls | null>; cols: number; rows: number; enabled: boolean }

// 战场按房间、席位与阵营重建。只在组件内保留三个相机中心和相对全景的倍率。
export default function Viewpoints({ camera, cols, rows, enabled }: Props) {
  const [slots, setSlots] = useState<(Position | null)[]>([null, null, null])
  const [host, open] = useState<HTMLElement | null>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  if (!enabled && host) open(null)
  if (!enabled) return null
  function close() {
    open(null)
    trigger.current?.focus({ preventScroll: true })
  }
  function update(index: number, view: Position | null) {
    setSlots(last => last.map((old, i) => index === i ? view : old))
  }
  return (
    <>
      <button type="button" ref={trigger} title="本局观察位" aria-label="本局观察位" aria-expanded={!!host}
        onKeyDown={e => { if (e.key === ' ' || e.key === 'Enter') e.stopPropagation() }}
        onClick={e => open(e.currentTarget.closest<HTMLElement>('.preview-board'))}>
        <Bookmark size={16} />
      </button>
      {host && createPortal(
        <div className="view-shade" onClick={e => { if (e.target === e.currentTarget) close() }}
          onMouseDown={e => {
            if (!(e.target as Element).closest('button:enabled')) e.preventDefault()
          }}
          onKeyDown={e => {
            // 操作观察位时，按键只用于菜单，不能传给战场军令。
            e.stopPropagation()
            if (e.key === 'Escape') close()
            if (e.key === 'Tab') {
              const buttons = e.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled')
              const first = buttons[0], last = buttons[buttons.length - 1]
              if (e.shiftKey ? e.target === first : e.target === last) {
                e.preventDefault()
                ;(e.shiftKey ? last : first).focus()
              }
            }
          }}>
          <section className="view-slots" aria-label="本局观察位">
            <header>
              <strong>观察位</strong><span>仅本席 · 保存中心与缩放</span>
              <button autoFocus type="button" aria-label="收起观察位" onClick={close}><X size={15} /></button>
            </header>
            {slots.map((view, i) => {
              const at = view && pick(view.x, view.y, cols, rows)
              const name = '观察位 ' + (i + 1)
              const action = view ? '覆盖' : '保存'
              return (
                <div key={i}>
                  <b>{name}</b>
                  <small aria-live="polite">{view
                    ? (at === null ? '边界' : coords(at, cols)) + ' · ' + view.zoom.toFixed(2) + '×'
                    : '未保存'}</small>
                  <button type="button" disabled={!view} aria-label={'跳转至' + name}
                    onClick={() => {
                      if (!view) return
                      camera.current?.jumpToView(view)
                      close()
                    }}>跳转</button>
                  <button type="button" aria-label={action + name} onClick={() => {
                    const position = camera.current?.viewpoint()
                    if (position) update(i, position)
                  }}>{action}</button>
                  <button type="button" disabled={!view} aria-label={'删除' + name}
                    onClick={e => {
                      e.currentTarget.parentElement?.querySelector<HTMLButtonElement>('button:nth-of-type(2)')?.focus()
                      update(i, null)
                    }}>删除</button>
                </div>
              )
            })}
          </section>
        </div>, host)}
    </>
  )
}
