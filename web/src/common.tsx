import { useEffect, useRef, useState, type ReactNode } from 'react'
import { X, Volume2, VolumeX } from 'lucide-react'
import type { Side, Kind, Terrain } from './types'
export { alliedForces as factions } from './victory'
export const kinds: Record<Kind, string> = { infantry: '步兵', cavalry: '骑兵', artillery: '炮兵' }
export const grounds: Record<Terrain, string> = {
  plain: '平原',
  forest: '森林',
  hill: '丘陵',
  town: '城镇',
  river: '河流',
  bridge: '桥梁',
  trench: '战壕',
}
const two = (n: number) => String(n).padStart(2, '0')
export function clock(minute: number) {
  const elapsed = minute + 360
  return two(Math.floor(elapsed / 60) % 24) + ':' + two(elapsed % 60)
}
export function day(minute: number, theater?: 'east') {
  const d = theater === 'east' ? new Date(Date.UTC(1914, 7, 17, 6, minute)) : new Date(Date.UTC(1914, 8, 6, 6, minute))
  return d.getUTCFullYear() + '.' + two(d.getUTCMonth() + 1) + '.' + two(d.getUTCDate())
}
export function coords(index: number, width: number) {
  return two((index % width) + 1) + ' · ' + two(Math.floor(index / width) + 1)
}
export function Brand() {
  return (
    <div className="brand">
      <img src="./crest.svg" alt="" />
      <span>战线</span>
      <i>1914</i>
    </div>
  )
}
export function Modal({
  title,
  close,
  children,
  large = false,
}: {
  title: string
  close: () => void
  children: ReactNode
  large?: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = dialog.current!
    d.showModal()
    return () => d.close()
  }, [])
  return (
    <dialog
      className={'panel-modal' + (large ? ' expanded' : '')}
      aria-label={title}
      ref={dialog}
      onCancel={close}
      onClick={(e) => {
        if (e.target === dialog.current) close()
      }}
    >
      <div>
        <div className="modal-title">
          <h2>{title}</h2>
          <button className="icon-btn" aria-label="关闭" onClick={close}>
            <X size={19} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}

import { soundEnabled, setSound, playCue } from './sound'

export function SoundSwitch() {
  const [on, setOn] = useState(soundEnabled)
  return (
    <button
      className="icon-btn"
      title={on ? '关闭音效' : '开启音效'}
      aria-label={on ? '关闭音效' : '开启音效'}
      onClick={() => {
        setSound(!on)
        setOn(!on)
        if (!on) playCue('select')
      }}
    >
      {on ? <Volume2 size={18} /> : <VolumeX size={18} />}
    </button>
  )
}
