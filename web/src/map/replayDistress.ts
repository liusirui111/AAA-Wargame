import type { Frame } from '../Replay'
import type { Side, Unit } from '../types'

type Distress = { frameIndex: number; at: number; minute: number; name: string }

// 记录首次观察到变化的帧。留存帧的时间间隔不固定，不反推中间缺失的分钟。
export function firstDistress(frames: readonly Frame[], index: number, side: Side) {
  let routed: Distress | null = null
  let cutOff: Distress | null = null
  let previous = new Map<string, Unit>()
  for (let frameIndex = 0; frameIndex <= index && frameIndex < frames.length; frameIndex++) {
    const { units, minute } = frames[frameIndex].state
    const current = new Map<string, Unit>()
    for (const unit of units) {
      if (unit.side !== side) continue
      current.set(unit.id, unit)
      const before = previous.get(unit.id)
      if (!before) continue
      // 同帧多支部队发生变化时，按快照顺序分别取第一支。
      if (!routed && !before.routed && unit.routed) {
        routed = { frameIndex, at: unit.at, minute, name: unit.name }
      }
      if (!cutOff && !before.cutOff && unit.cutOff) {
        cutOff = { frameIndex, at: unit.at, minute, name: unit.name }
      }
      if (routed && cutOff) return { routed, cutOff }
    }
    previous = current
  }
  return { routed, cutOff }
}
