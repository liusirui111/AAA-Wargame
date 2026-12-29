import { createContext, useEffect, useRef, useState } from 'react'
import type { Side, Unit } from './types'

export const SupplyConnection = createContext<number | null>(null)

type Props = {
  // 每次建立连接时更新，断线时传空。常规战场快照沿用同一标识。
  connectionId: number | null
  roomCode: string
  side: Side
  unit: Pick<Unit, 'id' | 'side' | 'cutOff'>
}

// 仅替换补给按钮中的文字，详情弹窗继续显示当前状态。
export function SupplyLabel({ connectionId, roomCode, side, unit }: Props) {
  if (unit.side !== side) return null
  if (connectionId == null) return <>{unit.cutOff ? '断供' : '补给畅通'}</>
  return <SupplyTransition key={JSON.stringify([connectionId, roomCode, side, unit.id])} cut={!!unit.cutOff} />
}

function SupplyTransition({ cut }: { cut: boolean }) {
  const previous = useRef(cut)
  const [restored, setRestored] = useState(false)
  useEffect(() => {
    const recovered = previous.current && !cut
    previous.current = cut
    setRestored(recovered)
    if (!recovered) return
    const timer = window.setTimeout(() => setRestored(false), 3000)
    return () => window.clearTimeout(timer)
  }, [cut])
  return <span aria-live="polite">{cut ? '断供' : restored ? '补给已恢复' : '补给畅通'}</span>
}
