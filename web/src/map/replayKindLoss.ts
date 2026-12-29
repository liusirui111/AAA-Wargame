import type { Side, State } from '../types'

type KindSample = Pick<State, 'minute' | 'kindLosses' | 'kindLossesSince'>

function count(n: number) {
  return Number.isSafeInteger(n) && n >= 0
}

// 只比较相邻记录里的己方兵种账。协议省略零起点，缺失的计数行则不能补零。
export function kindLossInterval(previous: KindSample | undefined, current: KindSample, side: Side, gapBefore = false) {
  if (!previous || gapBefore || !count(previous.minute) || !count(current.minute) || current.minute <= previous.minute)
    return null
  const start = previous.kindLossesSince === undefined ? 0 : previous.kindLossesSince
  const end = current.kindLossesSince === undefined ? 0 : current.kindLossesSince
  if (!count(start) || start !== end || start > previous.minute) return null
  const before = previous.kindLosses?.[side]
  const after = current.kindLosses?.[side]
  if (!Array.isArray(before) || !Array.isArray(after) || before.length !== 3 || after.length !== 3) return null

  const rows = []
  for (let i = 0; i < 3; i++) {
    const a = before[i], b = after[i]
    if (!a || !b || ![a.hp, a.units, b.hp, b.units].every(count) || b.hp < a.hp || b.units < a.units)
      return null
    rows.push({ hp: b.hp - a.hp, units: b.units - a.units })
  }
  return rows
}
