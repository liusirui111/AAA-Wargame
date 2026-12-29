import { memo, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Modal, coords } from './common'
import type { Formation } from './formation'
import type { ArmyOrder, State } from './types'
import { center, extent, pick as hit, RADIUS, STEP } from './map/geometry'
import { batchRows, routeKey } from './map/batchStops'
import './batch-stops.css'

// 用实际地形区分同尺寸剧本，控制权和部队变化不重建底图。
const codes = { river:1, forest:2, town:3, bridge:4, hill:5, trench:6, plain:7 }
function terrainKey(s: State) {
  return s.width + ':' + s.cells.map(c => String.fromCharCode(64 + codes[c.terrain] + (c.sea ? 8 : 0) + (c.objective ? 16 : 0))).join('')
}
function land(state: State, at: number) {
  const cell = state.cells[at]
  return cell && !cell.sea && cell.terrain !== 'river'
}
type Props = { f: Formation; state: State; disabled: boolean }
export default function BatchStops({ f, state, disabled }: Props) {
  const [open, setOpen] = useState(false)
  return <>
    <button type="button" disabled={disabled || f.waypoints.receipt?.status === 'awaiting'}
      onClick={() => setOpen(true)}>批量续站</button>
    {open && !disabled && !state.winner && createPortal(
      <Planner key={terrainKey(state)} f={f} state={state} close={() => setOpen(false)} />, document.body)}
  </>
}

function Planner({ f, state, close }: Omit<Props, 'disabled'> & { close: () => void }) {
  const { side, receipt, order } = f.waypoints
  const [zoom, setZoom] = useState(false)
  const [expired, expire] = useState(false)
  // 只用公开地形判断中心格。占位与分散落点由服务端按本方视野试算。
  const [point, pick] = useState<number | null>()
  const target = point != null && land(state, point) ? point : null
  const hint = point === undefined || target !== null ? ''
    : point === null || !state.cells[point] ? '未点中地图格，请点六边格内'
    : state.cells[point].sea ? '海面不能续站，请选陆地或桥梁'
    : '河面不能续站，请选陆地或桥梁'
  const [draft, setDraft] = useState<{ cmd: ArmyOrder; key: string } | null>(null)
  const rows = batchRows(state, side, f.group)
  const unitIds = rows.filter(r => !r.reason).map(r => r.u.id)
  const changed = f.waypoints.outdated(unitIds)
  const key = JSON.stringify([routeKey(rows), f.selectionKey, unitIds.map(id => f.waypoints.versions?.[id])])
  const result = draft && receipt?.order === draft.cmd ? receipt : null
  const committing = draft?.cmd.action === 'commit-waypoints'
  const stale = !!draft && (!result || (!committing && key !== draft.key))
  const busy = receipt?.status === 'awaiting'
  const preview = !stale && result?.status === 'accepted' ? result.preview : undefined
  const valid = preview && preview.stops.every(p => land(state, p.at))
  const label = (at: number) => [state.cells[at].name, coords(at, state.width)].filter(Boolean).join(' ')
  useEffect(() => {
    if (stale) { expire(true); setDraft(null) }
    if (committing && result?.status === 'accepted') close()
  }, [stale, committing, result, close])
  function issue(cmd: ArmyOrder) {
    expire(false)
    // 回执按命令对象匹配，保存实际发出的带版本报文。
    const sent = order(cmd)
    if (sent) setDraft({ cmd: sent, key })
  }
  const allowed = !changed && !busy && target !== null && unitIds.length >= 2 && unitIds.length <= 64
  return <Modal title="批量续站" large close={close}>
    <div className="batch-stops">
      <p><button aria-pressed={zoom} onClick={() => setZoom(!zoom)}>{zoom ? "全图" : "放大选点"}</button> 红圈中心 · 绿点续站 {target === null ? '尚未选点' : label(target)}<br />续站追加到队尾，抵达前一站后再寻路。</p>
      <div className="batch-chart" data-zoom={zoom}>
        <StopChart state={state} target={target} stops={valid ? preview.stops : []}
          select={at => {
            if (busy && (committing || receipt.order.type !== 'army' || receipt.order.action !== 'preview-waypoints')) return
            // 重选后撤销旧预览的关联，迟到的试算结果不能恢复确认按钮。
            expire(false)
            pick(at)
            setDraft(null)
          }} />
      </div>
      <strong role="status">{hint || (busy ? committing ? '提交中' : '正在试算落点'
        : result?.status === 'rejected' ? result.message
        : preview && !valid ? '预览落点无效，请重新预览'
        : changed ? '所选部队命令已变化，请重新核对'
        : expired ? '原预览已失效，请重新预览'
        : unitIds.length < 2 ? '至少需要两支可续站部队'
        : '可续站 ' + unitIds.length + ' 支 · 排除 ' + (rows.length - unitIds.length) + ' 支')}</strong>
      <ul>{rows.map(({ u, reason }) => {
        const stop = valid && preview.stops.find(p => p.unitId === u.id)
        return <li key={u.id}><span>{u.name}</span>
          <span data-skip={!!reason}>{reason || (stop ? label(stop.at) : '续站 ' + ((u.waypoints?.length ?? 0) + 1))}</span>
        </li>
      })}</ul>
      <footer onKeyDown={e => {
        if (e.repeat && (e.key === 'Enter' || e.key === ' ')) e.preventDefault()
      }}>
        <button key={preview?.previewId} className="primary" disabled={!valid || !allowed} onClick={event => {
          if (event.detail > 1) return
          if (valid && allowed) issue({ type: 'army', action: 'commit-waypoints', armyId: 0, previewId: preview.previewId })
        }}>确认续站</button>
        <button onClick={close}>{busy && committing ? '关闭' : '取消'}</button>
        {changed ? <button key="review" disabled={busy} onClick={() => {
          f.select(f.group.map(u => u.id))
          setDraft(null)
          expire(false)
        }}>重新核对</button> : <button key={key + ':' + target} className="primary" disabled={!!valid || !allowed} onClick={() => {
          if (allowed) issue({ type: 'army', action: 'preview-waypoints', armyId: 0, unitIds, target })
        }}>预览落点</button>}
      </footer>
    </div>
  </Modal>
}

function StopChart({ state, target, stops, select }: {
  state: State; target: number | null; stops: {at: number}[]; select: (at: number | null) => void
}) {
  const { width, height } = state
  const { w, h } = extent(width, height)
  function marker(at: number, radius: number, fill: string) {
    const {x, y} = center(at, width)
    return <circle key={at} cx={x} cy={y} r={radius} fill={fill} stroke="#fff4dc" strokeWidth={10} />
  }
  return <svg aria-label="选择续站中心格" viewBox={'0 0 ' + w + ' ' + h}
    onClick={e => {
      const matrix = e.currentTarget.getScreenCTM()
      if (!matrix) return
      const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse())
      const at = hit(p.x, p.y, width, height)
      select(at)
    }}>
    <BaseChart state={state} />
    {target !== null && marker(target, STEP * .78, '#b83419')}
    {stops.map(stop => marker(stop.at, STEP * .36, '#174c3e'))}
  </svg>
}

// 父组件按完整地形键重挂载，此处只画不随战况变化的地貌。
const BaseChart = memo(function BaseChart({ state }: { state: State }) {
  const { width } = state
  const colors = { river: '#7496a2', forest: '#859469', town: '#815438', bridge: '#f4eac8',
    hill: '#b7a172', trench: '#987850', plain: '#d7cba7' }
  const paths = new Map<string, string>()
  state.cells.forEach((cell, at) => {
    const { x, y } = center(at, width)
    const color = cell.sea ? "#35617b" : colors[cell.terrain]
    const tile = 'M' + x + ' ' + (y - RADIUS) + `l${STEP/2} ${RADIUS/2}v${RADIUS}l${-STEP/2} ${RADIUS/2} ${-STEP/2} ${-RADIUS/2}v${-RADIUS}Z`
    paths.set(color, (paths.get(color) ?? '') + tile)
  })
  return <>
    {Array.from(paths, ([color, d]) => <path key={color} d={d} fill={color} stroke={color} strokeWidth={1} />)}
    {state.cells.map((cell, at) => cell.objective && !cell.sea &&
      <circle key={at} cx={center(at,width).x} cy={center(at,width).y} r={STEP * .43} fill="#734729" stroke="#fff4dc" strokeWidth={10} />)}
  </>
}, () => true)
