import { kinds } from './common'
import { marchMinutes } from './march'
import { distance } from './map/observation'
import type { Side, State } from './types'
import './MarchHint.css'

type Props = { state: State; side: Side; selectedId: string; at: number }

// 只按所选己方部队的实际格与相邻格计算整格耗时，不查询目标占位、路线或剩余进度。
export function MarchHint({ state, side, selectedId, at }: Props) {
  const to = state.cells[at]
  if (!to || to.sea || to.terrain === 'river') return null
  const unit = state.units.find((u) => u.id === selectedId && u.side === side)
  if (!unit || distance(unit.at, at, state.width) !== 1) return null
  const from = state.cells[unit.at]
  const road = from.road && to.road ? '连续道路' : from.road ? '仅起点有路' : to.road ? '仅终点有路' : '无道路'
  return (
    <small className="march-hint">
      地形参考 · {road}
      <br />
      {(['infantry', 'cavalry', 'artillery'] as const).map((kind) => (
        <b key={kind} data-selected={unit.kind === kind}>
          {kinds[kind][0]}{marchMinutes(kind, to, from)}
        </b>
      ))}
      分钟/格
    </small>
  )
}
