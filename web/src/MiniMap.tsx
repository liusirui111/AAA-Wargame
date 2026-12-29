import { memo, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { ChevronDown, ChevronUp, Map as MapIcon } from 'lucide-react'
import { center, extent, pick, PITCH, RADIUS, STEP } from './map/geometry'
import type { Cell, Scenario, Side, State, Terrain } from './types'

const terrainColors: Record<Terrain, string> = {
  plain: '#aaa57a',
  forest: '#627353',
  hill: '#a18a63',
  river: '#60858a',
  bridge: '#aabcab',
  town: '#b78b71',
  trench: '#7c6650',
}

const halfWidth = STEP / 2
const halfRadius = Math.round(RADIUS * 50) / 100
const hexEdges = `l${halfWidth} ${halfRadius}v${2 * halfRadius}l-${halfWidth} ${halfRadius}l-${halfWidth} -${halfRadius}v-${2 * halfRadius}Z`

function hexAt(at: number, width: number) {
  const { x, y } = center(at, width)
  return `M${x} ${(y - RADIUS).toFixed(2)}${hexEdges}`
}

// 同色格子合并成一条路径，镜头移动时复用底图和迷雾层。
const Land = memo(function Land({ cells, width }: { cells: Cell[]; width: number }) {
  const paths = new Map<Terrain, string[]>()
  cells.forEach(({ terrain }, at) => {
    const hex = hexAt(at, width)
    const path = paths.get(terrain)
    if (path) path.push(hex)
    else paths.set(terrain, [hex])
  })
  return Array.from(paths, ([terrain, path]) => (
    <path key={terrain} fill={terrainColors[terrain]} d={path.join('')} />
  ))
}, (a, b) => a.width === b.width && (a.cells === b.cells || (
  a.cells.length === b.cells.length && a.cells.every((cell, at) => cell.terrain === b.cells[at].terrain)
)))

const Fog = memo(function Fog({ visible, width }: { visible: boolean[]; width: number }) {
  const path: string[] = []
  visible.forEach((seen, at) => {
    if (!seen) path.push(hexAt(at, width))
  })
  return path.length > 0 ? <path className="preview-mini-fog" d={path.join('')} /> : null
}, (a, b) => a.width === b.width && (a.visible === b.visible || (
  a.visible.length === b.visible.length && a.visible.every((seen, at) => seen === b.visible[at])
)))

export type ViewportBounds = { x: number; y: number; width: number; height: number }

type MiniMapProps = {
  map: Scenario | State
  side: Side
  viewport: ViewportBounds | null
  onNavigate: (at: number) => void
}

const Markers = memo(function Markers({ map, side }: Pick<MiniMapProps, 'map' | 'side'>) {
  const { width, height, cells, units } = map
  const battle = 'minute' in map ? map : null
  const visible = battle?.visible
  const scale = Math.max(1, width / 50, height / 35)
  const objectives = new Map<Side | 'neutral', string[]>()
  cells.forEach((cell, at) => {
    if (!cell.objective) return
    const owner = cell.owner || 'neutral'
    const { x, y } = center(at, width)
    const r = 19 * scale
    const symbol = `M${x} ${y - 16 - r}l${r} ${r}l-${r} ${r}l-${r} -${r}Z`
    const path = objectives.get(owner)
    if (path) path.push(symbol)
    else objectives.set(owner, [symbol])
  })
  return (
    <>
      {Array.from(objectives, ([owner, path]) => (
        <path key={owner} className={`preview-map-symbol preview-map-${owner}`} d={path.join('')} />
      ))}
      {visible && battle?.contacts?.map(({ at, kind }, index) => {
        if (visible[at]) return null
        const { x, y } = center(at, width)
        return (
          <circle
            key={`${at}-${kind}-${index}`}
            className="preview-map-contact"
            cx={x}
            cy={y + (cells[at].objective ? 19 : 0)}
            r={13 * scale}
          />
        )
      })}
      {units.map((unit) => {
        if (unit.side !== side && visible && !visible[unit.at]) return null
        const { x, y } = center(unit.at, width)
        return (
          <rect
            key={unit.id}
            className={`preview-map-symbol preview-map-${unit.side}`}
            x={x - 19 * scale}
            y={y + (cells[unit.at].objective ? 21 : 0) - 12 * scale}
            width={38 * scale}
            height={24 * scale}
          />
        )
      })}
    </>
  )
})

function bounded(value: number, size: number) {
  return Math.max(0, Math.min(size - 1, value))
}

function nearestCell(x: number, y: number, width: number, height: number) {
  const row = bounded(Math.round((y - RADIUS) / PITCH), height)
  const col = bounded(Math.floor(x / STEP - (row & 1) / 2), width)
  return row * width + col
}

export default function MiniMap({ map, side, viewport, onNavigate }: MiniMapProps) {
  const [open, setOpen] = useState(() => !window.matchMedia('(max-width: 760px), (pointer: coarse)').matches)
  const [cursor, setCursor] = useState<number | null>(null)
  const drag = useRef<{ id: number; last: number; next: number; frame: number | null } | null>(null)
  const { width, height, cells } = map
  const { w, h } = extent(width, height)
  const battle = 'minute' in map ? map : null
  const visible = battle?.visible
  const middle = nearestCell(
    viewport ? (viewport.x + viewport.width / 2) * w : w / 2,
    viewport ? (viewport.y + viewport.height / 2) * h : h / 2,
    width, height,
  )
  const target = cursor !== null && cursor < cells.length ? cursor : middle
  const targetPoint = center(target, width)

  useEffect(() => () => {
    const frame = drag.current?.frame
    if (frame != null) cancelAnimationFrame(frame)
    drag.current = null
  }, [open])

  function navigate(at: number) {
    setCursor(at)
    onNavigate(at)
  }

  function pointerCell(event: PointerEvent<SVGSVGElement>, captured: boolean) {
    const transform = event.currentTarget.getScreenCTM()
    if (!transform) return null
    const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(transform.inverse())
    const at = pick(x, y, width, height)
    return at ?? (captured ? nearestCell(x, y, width, height) : null)
  }

  function pointerDown(event: PointerEvent<SVGSVGElement>) {
    if (event.button !== 0 || drag.current) return
    const at = pointerCell(event, false)
    if (at === null) return
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { id: event.pointerId, last: at, next: at, frame: null }
    navigate(at)
  }

  function pointerMove(event: PointerEvent<SVGSVGElement>) {
    const active = drag.current
    if (!active || active.id !== event.pointerId) return
    const at = pointerCell(event, true)
    if (at === null) return
    active.next = at
    if (active.frame !== null || at === active.last) return
    active.frame = requestAnimationFrame(() => {
      active.frame = null
      if (active.next === active.last) return
      active.last = active.next
      navigate(active.last)
    })
  }

  function endDrag(event: PointerEvent<SVGSVGElement>) {
    const active = drag.current
    if (!active || active.id !== event.pointerId) return
    drag.current = null
    if (active.frame !== null) cancelAnimationFrame(active.frame)
    if (event.type !== 'pointerup') return
    const at = pointerCell(event, true)
    if (at !== null && at !== active.last) navigate(at)
  }

  function keyDown(event: KeyboardEvent<SVGSVGElement>) {
    let col = target % width
    let row = Math.floor(target / width)
    switch (event.key) {
      case 'ArrowLeft':
        col -= 1
        break
      case 'ArrowRight':
        col += 1
        break
      case 'ArrowUp':
        row -= 1
        break
      case 'ArrowDown':
        row += 1
        break
      case 'Enter':
      case ' ':
        break
      default:
        return
    }
    event.preventDefault()
    event.stopPropagation()
    if (event.repeat && (event.key === 'Enter' || event.key === ' ')) return
    col = bounded(col, width)
    row = bounded(row, height)
    navigate(row * width + col)
  }

  return (
    <div className="preview-mini">
      <button className="preview-mini-toggle" type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        <MapIcon size={14} aria-hidden="true" />
        <span>战场小图</span>
        {open ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronUp size={14} aria-hidden="true" />}
      </button>
      {open && <>
        <svg
          className="preview-mini-map"
          viewBox={`0 0 ${w} ${h}`}
          width={w}
          height={h}
          tabIndex={0}
          role="button"
          aria-label="点击或拖动小图定位，聚焦后用方向键移动"
          onPointerDown={pointerDown}
          onPointerMove={pointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onLostPointerCapture={endDrag}
          onKeyDown={keyDown}
          onBlur={() => setCursor(null)}
        >
          <g aria-hidden="true">
            <Land cells={cells} width={width} />
            {visible && <Fog visible={visible} width={width} />}
            <Markers map={map} side={side} />
            {viewport && (
              <rect
                className="preview-mini-viewport"
                x={viewport.x * w}
                y={viewport.y * h}
                width={viewport.width * w}
                height={viewport.height * h}
              />
            )}
            <circle className="preview-mini-cursor" cx={targetPoint.x} cy={targetPoint.y} r={31} />
          </g>
        </svg>
        <small className="preview-mini-hint">点击或拖动定位 <span>· 方向键移动</span></small>
      </>}
    </div>
  )
}
