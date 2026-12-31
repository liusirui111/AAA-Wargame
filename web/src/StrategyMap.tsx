import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Crosshair, Minus, Plus, Scan, Shield, Swords } from 'lucide-react'
import { Modal, coords } from './common'
import { armyName, formationStatus, type Formation } from './formation'
import { center, extent, neighbors, RADIUS, STEP } from './map/geometry'
import { drawSea, shore } from './map/coast'
import { grain, line } from './map/ink'
import type { Cell, LineMode, Side, State } from './types'
import {
  cityName,
  factionFor,
  forecastCapture,
  opposing,
  resolveSettlement,
  sectorFor,
  sectorsFor,
  situation,
  type City,
} from './victory'
import './strategy-map.css'

type Props = {
  state: State
  side: Side
  focus: (at: number) => void
  close: () => void
  formation: Formation
}
const countries = [
  { id: 'germany', name: '德国' },
  { id: 'austria', name: '奥匈' },
  { id: 'russia', name: '俄国' },
] as const

function country(city: City) {
  return city.owner ? countries.find(c => c.id === city.nation) : undefined
}

// 军事目标按当前阵营区分，盟友的城市同样属于防守目标。只切换选城，不发军令。
function CityShortcuts({ cities, side, selected, select }: {
  cities: City[]
  side: Side
  selected: City
  select: (at: number) => void
}) {
  const sorted = cities.filter(c => c.terrain === 'town').sort((a, b) =>
    Number(!!b.hq) - Number(!!a.hq) || b.points - a.points || (b.townLevel ?? 1) - (a.townLevel ?? 1) || a.at - b.at)
  function cycle(list: City[], label: string, nation?: string) {
    const index = list.findIndex(c => c.at === selected.at)
    const next = list[index + 1] ?? list[0]
    const title = next ? '查看' + cityName(next, next.at) + ' · ' + next.points + ' 分' : '暂无城市'
    return <button key={label} type="button" data-nation={nation} disabled={!next}
      title={title} aria-description={title} onClick={() => select(next.at)}>
      {nation ? <>{label} <b>{list.length}</b>城</> :
        <>{label}<span>{next ? cityName(next, next.at) : '无'}</span></>}
    </button>
  }
  if (!sorted.length) return null
  return <section className="strategy-nations" aria-label="重点城市">
    {sorted.some(country) && <div role="group" aria-label="各国控制城市">
      {countries.map(c => cycle(sorted.filter(city => country(city) === c), c.name, c.id))}
    </div>}
    <div role="group" aria-label="重点城市轮巡">
      {cycle(sorted.filter(c => c.owner === opposing(side)), '攻')}
      {cycle(sorted.filter(c => c.owner === side), '守')}
    </div>
  </section>
}

type Ground = Pick<State, 'width' | 'height' | 'cells'>

// 纸图与城市标记共用六角格中心。两侧留出战区签条和图框的位置。
function projection(width: number, height: number) {
  const { w, h } = extent(width, height)
  const ratio = Math.min(2, Math.max(1.1, w / h))
  const paperHeight = 1000 / ratio
  const scale = Math.min(930 / w, (paperHeight - 46) / h)
  const left = (1000 - w * scale) / 2
  const top = (paperHeight - h * scale) / 2
  function point(at: number) {
    const p = center(at, width)
    return { x: left + p.x * scale, y: top + p.y * scale }
  }
  return { ratio, paperHeight, scale, point, left, top, w, h }
}

function sameGround(a: Ground, b: Ground) {
  return (
    a.width === b.width &&
    a.height === b.height &&
    a.cells.every((c, at) => {
      const next = b.cells[at]
      return (
        c.terrain === next.terrain &&
        c.road === next.road &&
        c.sea === next.sea &&
        c.name === next.name &&
        c.objective === next.objective
      )
    })
  )
}

// 每秒的快照会重建格子数组。仅地貌变化时重绘底图，旗色、分数与选中态独立更新。
const Paper = memo(function Paper({ width, height, cells }: Ground) {
  const ref = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => {
    const canvas = ref.current!
    const { point, paperHeight, scale, left, top, w, h } = projection(width, height)
    canvas.width = 2000
    canvas.height = Math.round(paperHeight * 2)
    const c = canvas.getContext('2d')!
    c.scale(2, 2)
    const radius = RADIUS * scale
    const unit = STEP * scale
    const ground = { width, height, cells, units: [], name: '' }
    const coast = shore(ground)
    if (coast) {
      c.save()
      c.translate(left, top)
      c.scale(scale, scale)
      drawSea(c, ground, coast, scale, 0, 0, w, h)
      c.restore()
    }
    const rivers = new Path2D()
    const roads = new Path2D()
    const trees = new Path2D()
    const hills = new Path2D()
    const bridges = new Path2D()
    const water = (cell: Cell) => cell.terrain === 'river' || cell.terrain === 'bridge'
    c.lineJoin = 'round'
    c.lineCap = 'round'
    cells.forEach((cell, at) => {
      const { x, y } = point(at)
      if (cell.sea) return
      if (cell.terrain === 'forest') {
        for (const offset of [-0.42, 0, 0.42]) {
          const a = x + offset * radius
          const b = y + (offset ? 0.32 : -0.3) * radius
          trees.moveTo(a - radius * 0.22, b)
          trees.lineTo(a, b - radius * 0.55)
          trees.lineTo(a + radius * 0.22, b)
          trees.closePath()
        }
      } else if (cell.terrain === 'hill') {
        hills.moveTo(x - radius * 0.72, y + radius * 0.38)
        hills.quadraticCurveTo(x, y - radius, x + radius * 0.72, y + radius * 0.38)
        hills.moveTo(x - radius * 0.36, y + radius * 0.45)
        hills.quadraticCurveTo(x, y - radius * 0.25, x + radius * 0.36, y + radius * 0.45)
      }
      if (cell.terrain === 'bridge') bridges.rect(x - 2.6, y - 1.7, 5.2, 3.4)
      if (water(cell)) {
        rivers.moveTo(x, y)
        rivers.lineTo(x + 0.1, y)
      }
      if (!water(cell) && !cell.road) return
      const ring = neighbors(at, width, height)
      for (const [direction, other] of ring.entries()) {
        if (other < 0 || (other < at && !cells[other].sea)) continue
        const next = cells[other]
        const p = point(other)
        // 三格成环时省略横边，防止转弯处出现三角形。
        const across = direction % 3 === 0
        const above = cells[ring[5]]
        const below = cells[ring[1]]
        if (cell.road && next.road && !(across && (above?.road || below?.road))) {
          roads.moveTo(x, y)
          roads.lineTo(p.x, p.y)
        }
        if (water(cell) && water(next) && !(across && ((above && water(above)) || (below && water(below))))) {
          rivers.moveTo(x, y)
          rivers.lineTo(p.x, p.y)
        }
      }
    })
    c.fillStyle = '#63764c80'
    c.fill(trees)
    line(c, hills, '#97704373', 0.9)
    line(c, rivers, '#427c8d', Math.min(7, unit * 0.46))
    line(c, rivers, '#a2cbd0', Math.min(5, unit * 0.26))
    line(c, roads, '#fff6d581', 2.6)
    line(c, roads, '#91653eab', 1.1)
    c.fillStyle = '#6a4b32'
    c.fill(bridges)
    grain(c, 1914)
    c.font = 'bold 15px SimSun, serif'
    c.textAlign = 'center'
    cells.forEach((cell, at) => {
      if (!cell.name || cell.objective || !cell.sea) return
      const { x, y } = point(at)
      c.fillStyle = '#315a69'
      c.fillText([...cell.name].join('  '), x, y)
    })
  }, [width, height, cells])
  return <canvas ref={ref} aria-hidden="true" />
}, sameGround)

// 先排中枢，再排普通城市。四周均无空位的城市保留圆标和索引。
function plotCities(cities: City[], width: number, height: number) {
  const { point, paperHeight } = projection(width, height)
  const markers = cities.map((city) => ({ city, ...point(city.at) }))
  const occupied = markers.map(({ x, y }) => ({ x: x - 13, y: y - 14, w: 26, h: 28 }))
  return markers
    .sort((a, b) => Number(!!b.city.hq) - Number(!!a.city.hq))
    .map(({ x, y, city }) => {
      const name = cityName(city, city.at)
      const w = name.length * 14 + 5
      const h = 18
      const slots = [
        { x: x - w / 2, y: y + 15 },
        { x: x - w / 2, y: y - 36 },
        { x: x + 15, y: y - h / 2 },
        { x: x - w - 15, y: y - h / 2 },
      ]
      const label = slots.find(
        (p) =>
          p.x > 6 &&
          p.x + w < 994 &&
          p.y > 4 &&
          p.y + h < paperHeight - 4 &&
          occupied.every((r) => p.x + w <= r.x || p.x >= r.x + r.w || p.y + h <= r.y || p.y >= r.y + r.h),
      )
      if (label) occupied.push({ ...label, w, h })
      return { city, name, x, y, label }
    })
}

function Chart({
  state,
  cities,
  selected,
  select,
}: {
  state: State
  cities: City[]
  selected: City
  select: (at: number) => void
}) {
  const viewport = useRef<HTMLDivElement>(null)
  const paper = useRef<HTMLDivElement>(null)
  const [zoom, setZoom] = useState(1)
  const { width, height, cells } = state
  const { point, ratio, paperHeight } = projection(width, height)
  const { x, y } = point(selected.at)
  const names = sectorsFor(state)
  const east = state.theater === 'east'
  const forces = factionFor(state)
  const showPoints = !!state.victoryTarget || !!resolveSettlement(state).scoreTarget
  // 按战区实际分界行列的格心取中线，图框留白不参与战区划分。
  const edges = [1, 2].map((i) => {
    if (east) {
      const row = Math.ceil((i * height) / 3)
      return ((point((row - 1) * width).y + point(row * width).y) * 50) / paperHeight
    }
    const col = Math.ceil((i * width) / 3)
    return (point(width + col - 1).x + point(col).x) / 20
  })
  const zones = [0, ...edges, 100]
  useLayoutEffect(() => {
    const box = viewport.current!
    const sheet = paper.current!
    const resize = () => {
      const fit = Math.min(box.clientWidth, box.clientHeight * ratio)
      const size = zoom === 1 ? fit : Math.max(420, fit) * zoom
      sheet.style.width = size + 'px'
      box.scrollTo((size * x) / 1000 - box.clientWidth / 2, (size * y) / 1000 - box.clientHeight / 2)
    }
    const observer = new ResizeObserver(resize)
    observer.observe(box)
    resize()
    return () => observer.disconnect()
  }, [zoom, ratio, x, y])
  return (
    <div className="strategy-chart">
      <div
        className="strategy-viewport"
        ref={viewport}
        data-zoomed={zoom > 1}
        onPointerDown={(e) => {
          if (zoom === 1 || e.pointerType !== 'mouse' || e.button !== 0) return
          if (!(e.target as Element).closest('button')) e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          if (e.pointerType === 'mouse' && e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.scrollBy(-e.movementX, -e.movementY)
          }
        }}
      >
        <div className="strategy-paper" style={{ aspectRatio: ratio }} ref={paper}>
          <Paper width={width} height={height} cells={cells} />
          <div className={'strategy-zones' + (east ? ' horizontal' : '')} aria-hidden="true">
            {names.map((name, i) => (
              <span key={name} style={{ flexBasis: zones[i + 1] - zones[i] + '%' }}>
                <b>{name}</b>
              </span>
            ))}
          </div>
          <span className="strategy-north" aria-hidden="true">
            北
          </span>
          {plotCities(cities, width, height).map(({ city, name, x, y, label }) => {
            const nation = country(city)
            const title =
              name +
              (nation ? ' · ' + nation.name : '') +
              ' · ' +
              (city.owner ? forces[city.owner] : '中立') +
              (showPoints ? ' · ' + city.points + ' 分' : '') +
              (city.hq ? ' · 战略中枢' : '')
            return (
              <button
                key={city.at}
                type="button"
                data-at={city.at}
                data-side={city.owner}
                data-nation={nation?.id}
                className={'strategy-pin' + (city.hq ? ' is-hq' : '')}
                style={{ left: x / 10 + '%', top: (y * 100) / paperHeight + '%' }}
                aria-pressed={city.at === selected.at}
                aria-label={title}
                title={title}
                onClick={() => {
                  select(city.at)
                  if (paper.current!.clientWidth < 620) setZoom(2)
                }}
              >
                <b>{showPoints ? city.points : '•'}</b>
                {label && (
                  <span
                    style={{
                      left: 'calc(50% + ' + (label.x - x) / 10 + 'cqw)',
                      top: 'calc(50% + ' + (label.y - y) / 10 + 'cqw)',
                    }}
                  >
                    {name}
                  </span>
                )}
              </button>
            )
          })}
        </div>
      </div>
      <div className="strategy-key">
        <span data-side="blue">{forces.blue}</span>
        <span data-side="red">{forces.red}</span>
        {cities.some((c) => !c.owner) && <span>中立</span>}
        {cities.some((c) => c.hq) && <strong>★ 战略中枢</strong>}
        <div>
          <button aria-label="缩小战略图" disabled={zoom === 1} onClick={() => setZoom(zoom - 1)}>
            <Minus />
          </button>
          <button aria-label="显示全图" onClick={() => setZoom(1)}>
            <Scan />
          </button>
          <button aria-label="放大战略图" disabled={zoom === 3} onClick={() => setZoom(zoom + 1)}>
            <Plus />
          </button>
        </div>
      </div>
    </div>
  )
}

function Orders({ formation: f, at, close }: { formation: Formation; at: number; close: () => void }) {
  const a = f.active
  const planned = !!a && a.mode !== 'idle'
  const [queuedArmy, setQueuedArmy] = useState<number>()
  const later = planned && queuedArmy === a.id
  const full = f.queued >= 3
  const issue = (mode: LineMode) => {
    if (!a || f.busy || (later && full)) return
    f.issue(later ? `queue-${mode}` : mode, { line: [at] })
    close()
  }
  if (!f.armies.length) return <p className="strategy-empty">先在战场编组集团军，即可从总图下令。</p>
  return (
    <section className="strategy-orders">
      <label>
        指挥集团军
        <select
          aria-label="指挥集团军"
          value={a?.id ?? ''}
          disabled={f.busy}
          onChange={(e) => {
            const army = f.armies.find((item) => item.id === Number(e.target.value))
            if (army) f.selectArmy(army)
            setQueuedArmy(undefined)
          }}
        >
          <option value="" disabled>
            选择集团军
          </option>
          {f.armies.map((army) => (
            <option key={army.id} value={army.id}>
              {armyName(army.id)} · {army.members.length} 支 · {formationStatus(army)}
            </option>
          ))}
        </select>
      </label>
      {planned && (
        <div className="strategy-time">
          <button aria-pressed={!later} onClick={() => setQueuedArmy(undefined)}>
            立即执行
          </button>
          <button aria-pressed={later} disabled={full || !f.landRules} onClick={() => setQueuedArmy(a.id)}>
            排在后面
          </button>
        </div>
      )}
      {planned && (
        <p>
          阶段 {1 + f.queued}/4 ·{' '}
          {later
            ? full
              ? '队列已满，请改为立即执行。'
              : '保留原计划，排在末段之后。' + (a.paused ? '需恢复计划。' : '')
            : (full ? '队列已满。' : '') + '立即执行将替换计划、清空队列并结束手动接管。'}
        </p>
      )}
      <div className="strategy-actions">
        <button disabled={!a || f.busy || (later && full)} onClick={() => issue('attack')}>
          <Swords />
          进攻此城
        </button>
        <button disabled={!a || f.busy || (later && full)} onClick={() => issue('defend')}>
          <Shield />
          防守此城
        </button>
      </div>
    </section>
  )
}

export default function StrategyMap(props: Props) {
  // 切换战役时重新建立城市索引，旧图的选点和排队意图不带入新图。
  const { name, width, height, theater } = props.state
  return <CampaignMap key={JSON.stringify([name, width, height, theater, props.side])} {...props} />
}

function CampaignMap({ state, side, focus, close, formation }: Props) {
  const board = situation(state)
  const forces = factionFor(state)
  const other = opposing(side)
  const { scoreTarget, timeLimit, holdMinutes } = resolveSettlement(state)
  const showPoints = !!state.victoryTarget || !!scoreTarget
  const [at, setAt] = useState(
    () => board.cities.find((c) => c.hq === other && c.owner !== side)?.at ?? board.cities[0].at,
  )
  const city = board.cities.find((c) => c.at === at)!
  const labels = sectorsFor(state)
  const result = state.winner === 'draw' ? '平局' : state.winner && forces[state.winner] + '获胜'

  function estimate() {
    // 战后选城只用于查阅，胜负以服务端结算为准，控制分取终局地图。
    if (result) {
      return (
        <>
          <b>已结算 · {result}</b>
          <div>{forces.blue} {board.score.blue}　{forces.red} {board.score.red}</div>
        </>
      )
    }
    const projected = forecastCapture(state, board, city, side)
    const swing = projected.ours - projected.theirs - board.score[side] + board.score[other]
    return (
      <>
        <b>
          {city.owner === side ? '我方已控制' : '仅推演此城易手'}
          {showPoints && swing > 0 ? ' · 分差改善 +' + swing : ''}
        </b>
        <div>
          {forces[side]} {projected.ours}　{forces[other]} {projected.theirs}
        </div>
        {projected.immediate === 'draw' ? (
          <p>双方同分钟各自达成据点目标，判平局</p>
        ) : projected.immediate === side && projected.ourHQ ? (
          <p>占齐敌方中枢，满足迫降条件</p>
        ) : projected.immediate === other ? (
          <p>{forces[other]}满足取胜条件</p>
        ) : scoreTarget > 0 && (
          <p>{projected.ourTarget ? '满足分数线条件' : '距目标还差 ' + projected.need + ' 分'}</p>
        )}
        {projected.remaining > 0 && (
          <p>
            迫降{forces[other]}还需占领 {projected.remaining} 座中枢
          </p>
        )}
        {city.hq === side && city.owner === other && (
          <p>收复本方中枢，失守数降至 {board.bases[side].length - projected.theirRemaining} 座</p>
        )}
        {!projected.immediate && holdMinutes > 0 && (
          <p>
            {projected.hold.leader
              ? forces[projected.hold.leader] + '须再连续控制过半据点 ' + projected.hold.remaining + ' 分钟'
              : '连续控制 ' + projected.hold.threshold + ' 处据点 ' + holdMinutes + ' 分钟可获胜'}
          </p>
        )}
        {!projected.immediate && timeLimit > 0 && (
          <p>
            若到时仍未分胜负且比分不变，{projected.deadline === 'draw' ? '同分平局' : forces[projected.deadline] + '按控制分获胜'}
          </p>
        )}
        {!projected.immediate && !scoreTarget && !holdMinutes && !timeLimit && projected.remaining === 0 && (
          <p>全歼敌军可获胜</p>
        )}
      </>
    )
  }

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'm') {
        e.preventDefault()
        e.stopPropagation()
        close()
      }
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [close])
  return (
    <Modal large title="战略总图" close={close}>
      <div className="strategy-layout">
        <Chart state={state} cities={board.cities} selected={city} select={setAt} />
        <aside className="strategy-panel">
          <div className="strategy-score">
            <h3>{state.name}</h3>
            <small>
              {scoreTarget ? '分数线 ' + scoreTarget + ' 分' : showPoints ? '分数线已关闭' : board.cities.length + ' 处据点'}
            </small>
            <div className="strategy-tally">
              <strong data-side="blue">
                {forces.blue} <b>{board.score.blue}</b>
              </strong>
              <strong data-side="red">
                <b>{board.score.red}</b> {forces.red}
              </strong>
            </div>
            <div className="strategy-meter">
              <i data-side="blue" style={{ width: (board.score.blue * 100) / board.total + '%' }} />
              <i data-side="red" style={{ width: (board.score.red * 100) / board.total + '%' }} />
            </div>
            {(result || timeLimit > 0) && (
              <p className="strategy-time-limit">
                {result ? '已结算 · ' + result : <>距时限 {Math.max(0, timeLimit - state.minute)} / {timeLimit} 战场分钟</>}
              </p>
            )}
          </div>
          <CityShortcuts cities={board.cities} side={side} selected={city} select={setAt} />
          <div className="strategy-city">
            <label>
              城市索引
              <select aria-label="城市索引" value={at} onChange={(e) => setAt(Number(e.target.value))}>
                {labels.map((name, i) => (
                  <optgroup label={name} key={name}>
                    {board.cities
                      .filter((c) => sectorFor(state, c.at) === i)
                      .map((c) => (
                        <option key={c.at} value={c.at}>
                          {country(c) ? country(c)?.name + ' · ' : ''}{cityName(c, c.at)}
                          {c.hq ? ' ★' : ''}
                          {showPoints ? ' · ' + c.points + ' 分' : ''}
                        </option>
                      ))}
                  </optgroup>
                ))}
              </select>
            </label>
            <div className="strategy-city-head">
              <h3>{cityName(city, at)}</h3>
              <button
                onClick={() => {
                  focus(at)
                  close()
                }}
              >
                <Crosshair />
                定位城市
              </button>
            </div>
            <p>
              {labels[sectorFor(state, at)]} · {coords(at, state.width)} ·{' '}
              {country(city) ? country(city)?.name + ' · ' : ''}{city.owner ? forces[city.owner] : '中立'}
              {city.hq && <strong> ★ {forces[city.hq]}中枢</strong>}
            </p>
            <div className="strategy-estimate" aria-live="polite">
              {estimate()}
            </div>
          </div>
          {!state.winner && <Orders formation={formation} at={at} close={close} />}
        </aside>
      </div>
    </Modal>
  )
}
