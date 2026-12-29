import type { State } from '../types'

type Report = NonNullable<State['events']>[number]
type ReportFrame = { state: Pick<State, 'minute'>; events: Report[] }
export type ReportCategory = 'all' | NonNullable<Report['category']>
export const REPORT_LIMIT = 24

export function recentReports(frames: ReportFrame[], index: number, category: ReportCategory) {
  const reports: { event: Report; frameIndex: number; key: string }[] = []
  // 同一分钟可能有多帧。只从当前帧向前读，按分类命中后再计入展示上限。
  for (let frameIndex = index; frameIndex >= 0 && reports.length < REPORT_LIMIT; frameIndex--) {
    const { state, events } = frames[frameIndex]
    for (let i = events.length - 1; i >= 0 && reports.length < REPORT_LIMIT; i--) {
      const event = events[i]
      if (event.minute > state.minute || (category !== 'all' && event.category !== category)) continue
      reports.push({ event, frameIndex, key: `${frameIndex}-${i}` })
    }
  }
  return reports
}

// 只按本方已选部队的明确编号匹配，旧记录仍可从原分类查看。
export function unitReports(events: Report[], unitId: string) {
  return events.filter(event => event.category === 'combat' && event.unitId === unitId)
}
