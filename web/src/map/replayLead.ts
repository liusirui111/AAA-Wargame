import type { Cell, Side } from '../types'
import { pointsFor } from '../victory.ts'

type PublicFrame = { state: { minute: number; cells: Cell[] } }
type Lead = { index: number; minute: number; side: Side; blue: number; red: number }

// 整帧计分后比较。平分不抹掉上次领先方，首次建立领先不算反超。
export function leadChanges(frames: readonly PublicFrame[]) {
  const changes: (Lead & { before: Lead })[] = []
  let previous: Lead | undefined
  frames.forEach(({ state }, index) => {
    let blue = 0, red = 0
    for (const cell of state.cells) {
      if (!cell.objective) continue
      if (cell.owner === 'blue') blue += pointsFor(cell)
      if (cell.owner === 'red') red += pointsFor(cell)
    }
    if (blue === red) return
    const current: Lead = { index, minute: state.minute, side: blue > red ? 'blue' : 'red', blue, red }
    if (previous && previous.side !== current.side) changes.push({ before: previous, ...current })
    previous = current
  })
  return changes
}
