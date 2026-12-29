import { Crosshair } from 'lucide-react'
import { clock, day } from './common'
import './report-stamp.css'

type Props = {
  minute: number
  theater?: 'east'
  locate: boolean
  frameMinute?: number
}

export function ReportStamp({ minute, theater, locate, frameMinute }: Props) {
  // 战报发生时间与收到它的留存帧可能分属两天，不能用帧时间替换战报时间。
  const replay = frameMinute !== undefined
  const action = replay ? (locate ? '定位留存帧' : '回看留存帧') : (locate ? '定位当前地图' : '')
  return (
    <span className="report-stamp">
      <time>{day(minute, theater)} <b>{clock(minute)}</b></time>
      {action && <span>{locate && <Crosshair size={13} aria-hidden="true" />}{action}</span>}
      {replay && frameMinute !== minute && (
        <small>留存帧时间 {day(frameMinute, theater)} {clock(frameMinute)}</small>
      )}
    </span>
  )
}
export function ReportCalculation({ calc }: { calc?: string }) {
  if (!calc?.trim()) return null
  // 只认本条受击实算中的完整提示，混合火力的损失仍按本轮合计展示。
  const friendlyBarrage = calc.startsWith('受击合计 ') &&
    calc.split('\n').includes('受到己方炮击波及，实际损失按本轮合计结算')
  return (
    <details className="report-calculation">
      <summary>战报实算{friendlyBarrage && ' · 含己方炮击波及'}</summary>
      <div>{calc}</div>
    </details>
  )
}
