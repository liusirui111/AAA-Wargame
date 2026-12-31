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

// 以当前快照为终点，向前取窗口内同一起算点的有效累计值。留帧压缩不影响两端相减。
export function recentLoss(frames: readonly { state: Sample }[], current: Sample, side: Side) {
  let start = current
  for (let i = frames.length - 1; i >= 0; i--) {
    const sample = frames[i].state
    // 时间回退后旧档案可能尚未清空，不能沿用上一段的记录。
    if (sample.minute > current.minute) return null
    if (sample.minute < current.minute - 60) break
    if (sample.minute === start.minute) continue
    if (!lossInterval(sample, start, side)) break
    start = sample
  }
  return lossInterval(start, current, side)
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

export type LossWindow = readonly { state: Sample }[]

// 仅保留本方每个战场分钟的最后一份累计值，含两端最多 61 条，不引用战局对象。
export function appendLossSample(history: LossWindow, state: Sample, side: Side): LossWindow {
  const minute = state.minute
  const since = state.casualtiesSince ?? 0
  const own = state.casualties?.[side]
  if (!own || ![minute, since, own.hp, own.units].every(n => Number.isSafeInteger(n) && n >= 0) || since > minute)
    return history.length ? [] : history

  const last = history.at(-1)?.state
  const prior = last?.casualties?.[side]
  const next = { state: { minute, casualtiesSince: since, casualties: { [side]: { hp: own.hp, units: own.units } } } }
  if (!last || !prior || since !== last.casualtiesSince || minute < last.minute ||
      own.hp < prior.hp || own.units < prior.units) return [next]
  if (minute === last.minute && own.hp === prior.hp && own.units === prior.units) return history
  return [...history.filter(f => f.state.minute >= minute - 60 && f.state.minute < minute), next]
}
