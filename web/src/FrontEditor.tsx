import { useEffect, useState } from 'react'
import { coords, grounds, Modal } from './common'
import { armyName } from './formation'
import { defenseEstimate } from './map/defenseEstimate'
import { frontChoices, sameFront, type End } from './map/frontEdit'
import type { Army, State } from './types'
import './front-editor.css'

type Props = {
  army: Army
  state: State
  baseLine: number[]
  busy: boolean
  close: () => void
  submit: (line: number[]) => void
}

export function FrontEditor({ army, state, baseLine, busy, close, submit }: Props) {
  const [end, setEnd] = useState<End>('first')
  const [choice, select] = useState<number | 'short' | null>(null)
  const [expired, expire] = useState(false)
  const changed = !sameFront(army, baseLine)
  // 已失效的预案不能因为队友后来改回相同形状而重新生效。
  useEffect(() => {
    if (changed) expire(true)
  }, [changed])
  const { anchor, directions, short } = frontChoices(state, baseLine, end)
  const line = choice === 'short' ? short : directions.find(d => d.at === choice)?.line
  // 微调不召回手动部队，估算沿用排队时的兵力口径。
  const before = defenseEstimate(state, army, baseLine, true)
  const after = line ? defenseEstimate(state, army, line, true) : before
  const stale = changed || expired
  const locked = stale || busy || !!state.winner
  const point = (at: number) => coords(at, state.width)
  return (
    <Modal title="调整防线" close={close}>
      <div className="front-editor">
        <header>{armyName(army.id)} · {army.paused ? '仍暂停' : '固守'} · 保留后续阶段和手动接管</header>
        <div className="front-ends">
          {(['first', 'last'] as const).map(key => (
            <button key={key} type="button" aria-pressed={end === key} disabled={locked}
              onClick={() => { setEnd(key); select(null) }}>
              {key === 'first' ? '首端' : '尾端'}　{point(baseLine[key === 'first' ? 0 : baseLine.length - 1])}
            </button>
          ))}
        </div>
        <div className="front-compass" role="group" aria-label="沿六方向延长一格">
          {directions.map(({ at, direction, reason, line: possible }) => (
            <button key={direction} type="button" disabled={locked || !possible}
              aria-pressed={at === choice} onClick={() => select(at)}>
              <b>{direction}</b>
              {at >= 0 && <span>{point(at)}</span>}
              <small>{reason || state.cells[at].name || grounds[state.cells[at].terrain]}</small>
            </button>
          ))}
          <div>当前端点<b>{point(anchor)}</b></div>
        </div>
        <button className="front-shorten" type="button" disabled={locked || !short}
          aria-pressed={choice === 'short'} onClick={() => select('short')}>
          {short ? '缩短一格 · 移除 ' + point(anchor) : baseLine.length === 1 ? '仅剩一格，不能缩短' : '需保留可驻军格'}
        </button>
        <div className="front-preview" role="status">
          {stale ? <strong>防线已变更，请关闭后重新调整。</strong> : <>
            <b>防线 {baseLine.length} → {line?.length ?? baseLine.length} 格</b>
            <b>理论缺口 {before.gap} → {after.gap} 格</b>
            <span>{choice === 'short' ? '缩短一格' : choice !== null && line ? '延长至 ' + point(choice) : '点选方向延长一格或选择缩短'}
              {' · 可填线步骑 ' + before.ready + ' 支'}</span>
          </>}
        </div>
        <footer>
          <button type="button" onClick={close}>取消</button>
          <button type="button" disabled={locked || !line} onClick={() => {
            if (locked || !line) return
            submit(line)
            close()
          }}>确认调整</button>
        </footer>
      </div>
    </Modal>
  )
}
