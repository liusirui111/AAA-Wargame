import type { State, Side } from '../types'

type Sample = Pick<State, 'minute' | 'casualties' | 'casualtiesSince'>

// 协议省略零起点，但已统计的零损失仍有本方计数。缺失计数不能补零。
export function lossInterval(previous: Sample | undefined, current: Sample, side: Side) {
  if (!previous) return null
  const before = previous.casualties?.[side]
  const after = current.casualties?.[side]
  if (!before || !after) return null
  const start = previous.casualtiesSince ?? 0
  const elapsed = current.minute - previous.minute
  if (![start, previous.minute, current.minute, before.hp, after.hp, before.units, after.units]
    .every(n => Number.isSafeInteger(n) && n >= 0)) return null
  if (start !== (current.casualtiesSince ?? 0) || start > previous.minute || elapsed <= 0 ||
      after.hp < before.hp || after.units < before.units) return null
  const hp = after.hp - before.hp
  return { hp, units: after.units - before.units, elapsed, rate: hp / elapsed }
}

// 只比较有效相邻帧的原始比率，严格超过才替换，保留最早的并列区间。
export function peakLossIndex(frames: readonly { state: Sample }[], side: Side) {
  let peak: number | null = null
  let highest = 0
  for (let i = 1; i < frames.length; i++) {
    const interval = lossInterval(frames[i - 1].state, frames[i].state, side)
    if (interval && interval.rate > highest) {
      peak = i
      highest = interval.rate
    }
  }
  return peak
}
