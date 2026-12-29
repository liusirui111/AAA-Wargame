import { useLayoutEffect, useState } from 'react'
import { MapPin, LocateFixed, X } from 'lucide-react'
import { coords } from './common'
import type { TeamSignal } from './session'
import './team-ping.css'

// 一次点选绑定一条连接。断线、队友离开或其他模式接管后，旧点选不会恢复。
export function useTeamPing(signal: TeamSignal | null, blocked: boolean, focus: (at: number) => void) {
  const [armed, arm] = useState<TeamSignal['send'] | null>(null)
  const active = !!signal && !blocked && armed === signal.send
  useLayoutEffect(() => {
    if (!active) arm(null)
  }, [active])
  const cancel = () => arm(null)
  const pick = (at: number, right: boolean) => {
    if (!active) return
    cancel()
    if (!right) signal.send(at)
  }
  const notice = signal?.notice
  const bar = signal && (
    <div className="team-ping" role="group" aria-label="同方地图提醒">
      <button type="button" className="team-ping-toggle" disabled={blocked}
        aria-pressed={active} aria-label={active ? '取消提醒' : '提醒队友'}
        title={blocked ? '请先结束当前操作' : active ? '右键或 Esc 取消' : '点选一格提醒在线队友，不下达军令。每 3 秒可发一次'}
        onClick={e => {
          // 鼠标点选后不把战场空格键留给按钮，键盘操作仍保留焦点。
          if (e.detail) e.currentTarget.blur()
          if (active) cancel()
          else arm(() => signal.send)
        }}>
        {active ? <><X size={15}/>取消点选</> : <><MapPin size={15}/>提醒队友</>}
      </button>
      {active ? <strong>点格提醒 · 不下令</strong> : !notice && <span>仅同方可见</span>}
      <div role="status" aria-live="polite" aria-atomic="true">
        {notice && <button type="button" className="team-ping-notice"
          title={'定位到 ' + coords(notice.at, signal.width) + '，格号 ' + notice.at}
          onClick={() => focus(notice.at)}>
          <LocateFixed size={15}/>注意此处 · 格 {notice.at}
        </button>}
      </div>
    </div>
  )
  return { active, bar, pick, cancel }
}
