import type { State } from '../types'

// 只看本部最近一小时的停军记录。旧档缺编号时不按番号、坐标或正文推断。
export function recentMarchStop(state: Pick<State, 'minute' | 'events'>, unitId: string) {
  const { events, minute } = state
  if (!events || !unitId) return
  // 战报按发生顺序追加，同一分钟以后写入的为准。
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]
    if (event.category === 'march-stop' && event.unitId === unitId &&
      event.minute <= minute && event.minute >= minute - 60) return event
  }
}
