import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  Undo2,
  Box,
  ChevronsLeft,
  ChevronsRight,
  Grid3X3,
  Landmark,
  Layers,
  Minus,
  Plus,
  RotateCcw,
  ScanSearch,
  Swords,
  Target,
  Truck,
} from 'lucide-react'
import MapView, { type CameraControls } from './map/MapView'
import Viewpoints from './Viewpoints'
import { avoidPins, MarchHint } from './MarchHint'
import { CombatBubbleLayer } from './Engagements'
import type { CombatPin } from './map/combatSites'
import MiniMap, { type ViewportBounds } from './MiniMap'
import { clock, coords, grounds, kinds } from './common'
import { frontage } from './map/operations'
import type { MapProps, Scenario, Settlement, Side, State, Terrain } from './types'
import { cityName, factionFor, goalSummary, pointsFor, resolveSettlement, situation } from './victory'
import './preview.css'
import './MapControls.css'

export type BoardProps = {
  landRules?: boolean
  field?: MapProps['field']
  map: Scenario | State
  side: Side
  selectedId: string | null
  onCell: MapProps['onCell']
  center: { at?: number; seq: number; overview?: number[]; overviewArmy?: number; closeUp?: boolean } | null
  aimMode?: MapProps['aimMode']
  plannedAt?: number | null
  marchPath?: MapProps['marchPath']
  onInspect?: (at: number | null) => void
}

const terrainHelp: Partial<Record<Terrain, string>> = {
  forest: '减慢行军，遮蔽部队',
  hill: '减慢行军，扩大视野',
  river: '不可通行，请从桥梁过河',
  bridge: '可跨越河流',
  trench: '减慢行军，遮蔽部队',
}

function MapScale({
  spacing,
  cols,
  viewport,
}: {
  spacing: number
  cols: number
  viewport: ViewportBounds | null
}) {
  const units = Math.min(cols, 96 / spacing)
  const decade = 10 ** Math.floor(Math.log10(units))
  const step = units >= decade * 5 ? 5 : units >= decade * 2 ? 2 : 1
  const cells = Number((step * decade).toPrecision(2))
  const coverage = viewport ? viewport.width * viewport.height : 1
  const level = coverage >= 0.95 ? '全景' : coverage >= 0.14 ? '区域' : '局部'

  return (
    <div className="preview-scale" role="img" aria-label={`${level}视图，比例尺 ${cells} 格`}>
      <span className="preview-scale-level">{level}</span>
      <i style={{ width: cells * spacing }} />
      <span>{cells} 格</span>
    </div>
  )
}

export function Board({
  landRules,
  map,
  side,
  selectedId,
  onCell,
  center,
  aimMode,
  plannedAt,
  marchPath,
  field,
  onInspect,
}: BoardProps) {
  const [grid, setGrid] = useState(true)
  const [peek, setPeek] = useState(false)
  const camera = useRef<CameraControls>(null)
  function returnView() {
    release(center?.seq)
    camera.current?.returnToView()
  }
  const [history, setHistory] = useState(false)
  const [combatPins, setCombatPins] = useState<CombatPin[]>([])
  const canReturn = history && !!field && !field.drawing && !field.proposal && !field.box && !peek
  const terrainOnly = peek && !!field && !field.drawing && !field.proposal && !field.box
  const [models, setModels] = useState(() => localStorage.getItem('front1914.pieces') !== 'counters')
  const [overlay, setOverlay] = useState<NonNullable<MapProps['overlay']>>('normal')
  const options = (value: 'frontage' | 'supply') =>
    setOverlay((active) => (active === value ? 'normal' : value))
  const toggleModels = () => {
    localStorage.setItem('front1914.pieces', models ? 'counters' : 'models')
    setModels(!models)
  }
  useEffect(() => {
    if (!field) return
    function key(e: KeyboardEvent) {
      if (
        e.defaultPrevented ||
        e.repeat ||
        e.metaKey ||
        e.altKey ||
        e.ctrlKey ||
        e.isComposing ||
        (e.target instanceof HTMLElement &&
          (e.target.isContentEditable || e.target.closest('input,select,textarea'))) ||
        document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')
      )
        return
      const k = e.key.toLowerCase()
      if (k === 'backspace' && !e.shiftKey && canReturn) returnView()
      else if (k === 'd') setPeek(true)
      else if (k === 'v') toggleModels()
      else if (k === 'l') options('supply')
      else if (k === 'j' && landRules) options('frontage')
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', key)
    const release = () => setPeek(false)
    const keyUp = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === 'd') release()
    }
    window.addEventListener('keyup', keyUp)
    window.addEventListener('blur', release)
    return () => {
      window.removeEventListener('keydown', key)
      window.removeEventListener('keyup', keyUp)
      window.removeEventListener('blur', release)
    }
  }, [!!field, models, landRules, canReturn, center?.seq])
  const [legend, setLegend] = useState(false)
  // 折叠只影响当前工具栏，战场布局与小地图各自管理原有开关。
  const [toolsFolded, setFolded] = useState(() =>
    !!field && window.matchMedia('(max-width: 360px) and (max-height: 560px)').matches
  )
  // 全览只临时收起工具。主动展开、离开本军或返回原视角后结束临时布局。
  const [released, release] = useState<number>()
  // 从单兵回到本军时不产生新镜头，离军即结束上一轮临时收起。
  useEffect(() => {
    if (center?.overviewArmy && center.overviewArmy !== field?.activeId) release(center.seq)
  }, [center?.overviewArmy, center?.seq, field?.activeId])
  const compactArmy = !!center?.overviewArmy && center.overviewArmy === field?.activeId &&
    released !== center.seq && !field.drawing && !field.box && !field.proposal &&
    window.matchMedia('(max-width: 400px) and (orientation: portrait)').matches
  const folded = compactArmy || toolsFolded
  const foldLabel = folded ? '展开地图工具' : '收起地图工具'
  const gesture = field?.proposal
    ? '点击据点换目标 · 右键取消预案'
    : field?.quickStage
      ? 'Shift + 空地拖画 · 追加进攻'
      : field
        ? '左拖框选 · 右拖平移 · 滚轮缩放'
        : '拖动平移 · 滚轮缩放'
  const legendId = useId()
  const [hovered, setHovered] = useState<number | null>(null)
  const [spacing, setSpacing] = useState(0)
  const [viewport, setViewport] = useState<ViewportBounds | null>(null)
  const [focus, setFocus] = useState<MapProps['focus']>(null)
  const centerAt = center?.at
  const centerSeq = center?.seq
  useEffect(() => {
    if (centerAt !== undefined || center?.closeUp) {
      setFocus((last) => ({
        action: 'locate',
        at: centerAt,
        overview: center?.overview,
        closeUp: center?.closeUp,
        seq: (last?.seq ?? 0) + 1,
      }))
    }
  }, [centerAt, centerSeq])

  const command = (action: 'in' | 'out' | 'reset') => {
    setFocus((last) => ({ action, seq: (last?.seq ?? 0) + 1 }))
  }
  function examine() {
    const at =
      map.units.find((u) => u.id === selectedId)?.at ?? map.units.find((u) => u.id === field?.selected[0])?.at
    setFocus((last) => ({ action: 'locate', closeUp: true, at, seq: (last?.seq ?? 0) + 1 }))
  }
  const navigate = useCallback((at: number) => {
    setFocus((last) => ({ action: 'center', at, seq: (last?.seq ?? 0) + 1 }))
  }, [])
  const inspect = (at: number | null) => {
    setHovered(at)
    onInspect?.(at)
  }
  const battle = 'minute' in map ? map : null
  const visible = battle?.visible
  const factions = factionFor(map)
  const hoveredCell = hovered === null ? null : map.cells[hovered]
  const fogged = visible && hovered !== null && !visible[hovered]
  const contact = fogged && battle && !battle.winner && visible[hovered] === false
    ? battle.contacts?.reduce<NonNullable<State['contacts']>[number] | undefined>((latest, item) => {
        // 目击按战场累计分钟过期，跨午夜也不按钟表时刻相减。
        const age = battle.minute - item.minute
        if (item.at === hovered && item.minute >= 0 && age >= 0 && age < 60 &&
            (!latest || item.minute > latest.minute)) return item
        return latest
      }, undefined)
    : undefined
  const enemy =
    hovered !== null && visible?.[hovered]
      ? map.units.find((unit) => unit.at === hovered && unit.side !== side)
      : undefined
  const friendly =
    hovered !== null && battle ? map.units.find((u) => u.at === hovered && u.side === side) : null
  const pieces = !!battle && models

  return (
    <div data-army-view={compactArmy || undefined} className={'preview-board map-controls-host' + (terrainOnly ? ' terrain-only' : '')}>
      <MapView
        ref={camera}
        onHistory={battle ? setHistory : undefined}
        onCombatPins={battle ? setCombatPins : undefined}
        scenario={map}
        terrainOnly={terrainOnly}
        miniatures={pieces}
        overlay={overlay}
        selectedId={selectedId}
        field={field}
        side={side}
        grid={grid}
        editing={false}
        focus={focus}
        aimMode={aimMode}
        plannedAt={plannedAt}
        marchPath={marchPath}
        onCell={onCell}
        onHover={inspect}
        onZoom={setSpacing}
        onViewport={setViewport}
      />
      {battle && !battle.winner && (
        <CombatBubbleLayer s={battle} side={side}
          pins={terrainOnly || aimMode || field?.drawing || field?.box || field?.proposal ? [] : combatPins}
          locate={at => setFocus(last => ({ action: 'locate', at, closeUp: true, seq: (last?.seq ?? 0) + 1 }))} />
      )}
      {hoveredCell && hovered !== null && (
        <div ref={avoidPins} className="preview-hover">
          <span>{hoveredCell.name || `地块 ${coords(hovered, map.width)}`}</span>
          <small>
            {hoveredCell.sea ? '海面' : grounds[hoveredCell.terrain]}
            {hoveredCell.road && ' · 道路'}
            {hoveredCell.objective && !map.victoryTarget && ` · ${hoveredCell.owner ? factions[hoveredCell.owner] : '中立'}据点`}
          </small>
          {hoveredCell.objective && !!map.victoryTarget && (
            <small className="preview-objective">
              {pointsFor(hoveredCell)} 分 · 当前控制：{hoveredCell.owner ? factions[hoveredCell.owner] : '中立'}
            </small>
          )}
          {hoveredCell.hq && <small>{factions[hoveredCell.hq]}战略中枢</small>}
          {visible && (
            <small className={fogged ? 'preview-fog-text' : ''}>{fogged ? '视野外' : '视野内'}</small>
          )}
          {!terrainOnly && enemy && <small>敌军接触 · {kinds[enemy.kind]}</small>}
          {!terrainOnly && friendly && (
            <small>
              {friendly.name} · 兵力 {friendly.hp}
              {landRules ? ' · 组织 ' + (100 - (friendly.disruption ?? 0)) : ''}
            </small>
          )}
          {landRules && !!frontage[hoveredCell.terrain] && (
            <small>正面容纳 {frontage[hoveredCell.terrain]} 支步骑 · 炮兵另计</small>
          )}
          {contact && battle && !friendly && !terrainOnly && (
            <small>
              最后目击 · {kinds[contact.kind]} · {clock(contact.minute)}
              <br />距今 {battle.minute - contact.minute} 战场分钟<br />当前位置未知
            </small>
          )}
          {hoveredCell.sea ? (
            <small>陆军无法通行</small>
          ) : terrainHelp[hoveredCell.terrain] && <small>{terrainHelp[hoveredCell.terrain]}</small>}
          {battle && !battle.winner && selectedId !== null && !terrainOnly && (!aimMode || aimMode === 'move') &&
            !field?.drawing && !field?.box && !field?.proposal && (
              <MarchHint state={battle} side={side} selectedId={selectedId} at={hovered} />
            )}
        </div>
      )}
      <div className="preview-tools map-control-rail" role="group" aria-label="地图工具" data-folded={folded}>
        <button
          type="button"
          className="map-control-fold"
          aria-label={foldLabel}
          title={foldLabel}
          aria-expanded={!folded}
          onClick={() => {
            setLegend(false)
            release(center?.seq)
            setFolded(!folded)
          }}
        >
          {folded ? (field ? <span style={{ fontSize: 12, whiteSpace: "nowrap" }}>工具</span> : <ChevronsRight size={17} />) : <ChevronsLeft size={17} />}
        </button>
        {legend && !compactArmy && (
          <div className="preview-legend" id={legendId} role="group" aria-label="地图图例" tabIndex={0}>
            <span>
              <i className="preview-key preview-key-objective" />
              {map.victoryTarget ? '胜利点' : '据点'}
            </span>
            {battle && (
              <>
                <span>
                  <i className={`preview-key preview-map-${side}`} />
                  己方部队
                </span>
                <span>
                  <i className={`preview-key preview-map-${side === 'blue' ? 'red' : 'blue'}`} />
                  敌方部队
                </span>
              </>
            )}
            {visible && (
              <>
                <span>
                  <i className="preview-key preview-key-fog" />
                  视野外
                </span>
                <span>
                  <i className="preview-key preview-key-contact" />
                  最后目击
                </span>
              </>
            )}
            <span>
              <i className="preview-key preview-key-viewport" />
              视口范围
            </span>
            <small className="map-pointer-help">{gesture}</small>
            <small className="map-touch-help">{field?.box ? '拖动框选' : '拖动平移 · 双指缩放'}</small>
            {overlay === 'supply' && (
              <small>青绿畅通 · 黄色不足 30 · 红色断供<br />选中部队显示按已知敌情估算的补给线</small>
            )}
            {overlay === 'frontage' && (
              <small>一点窄桥 · 两点受限 · 平原三队<br />金色夹击 · 蓝色协同 · 虚线超宽</small>
            )}
          </div>
        )}
        <button type="button" aria-label="放大地图" title="放大地图" onClick={() => command('in')}>
          <Plus size={16} />
        </button>
        <button type="button" aria-label="缩小地图" title="缩小地图" onClick={() => command('out')}>
          <Minus size={16} />
        </button>
        <button
          type="button"
          aria-label="网格"
          title="网格"
          aria-pressed={grid}
          onClick={() => setGrid((value) => !value)}
        >
          <Grid3X3 size={15} />
        </button>
        {canReturn && (
          <button type="button" className="map-control-return" aria-label="返回上个视角" aria-keyshortcuts="Backspace" title="返回上个视角 · Backspace"
            onClick={returnView}>
            <Undo2 size={16} />
          </button>
        )}
        {battle && !battle.winner && (
          <Viewpoints camera={camera} cols={map.width} rows={map.height}
            enabled={!!field && !field.drawing && !field.proposal && !field.box && !peek && !folded && !legend && spacing > 0} />
        )}
        <button type="button" aria-label="恢复全景" title="恢复全景" onClick={() => command('reset')}>
          <RotateCcw size={15} />
        </button>
        <button
          type="button"
          className="map-control-legend"
          aria-label="图例"
          title={'图例 · ' + gesture}
          aria-expanded={legend}
          aria-controls={legend ? legendId : undefined}
          onClick={() => setLegend(!legend)}
        >
          <Layers size={15} />
        </button>
        {battle && (
          <button
            type="button"
            className="pieces-toggle"
            aria-label="微缩兵模"
            title="V 切换兵模与军标 · 按住 D 暂看地形"
            aria-pressed={models}
            onClick={toggleModels}
          >
            <Box size={15} />
            <span>{models ? (spacing >= 39 ? '兵模' : '远景') : '军标'}</span>
          </button>
        )}
        {field && (
          <button
            type="button"
            aria-label="补给图层"
            title="补给图层 · L · 青绿畅通，黄色不足 30，红色断供"
            aria-pressed={overlay === 'supply'}
            onClick={() => options('supply')}
          >
            <Truck size={15} />
          </button>
        )}
        {field && landRules && (
          <button
            type="button"
            aria-label="交战图层"
            title="交战图层 · J · 金色夹击，蓝色协同，虚线超宽"
            aria-pressed={overlay === 'frontage'}
            onClick={() => options('frontage')}
          >
            <Swords size={15} />
          </button>
        )}
        {field && (
          <button type="button" aria-label="战术近景" title="聚焦当前区域或所选部队 · X" onClick={examine}>
            <ScanSearch size={15} />
          </button>
        )}
      </div>
      <div
        className={
          'preview-map-dock map-control-dock' + (viewport && viewport.width * viewport.height >= 0.95 ? ' full-view' : '')
        }
      >
        <MiniMap map={map} side={side} viewport={viewport} onNavigate={navigate} />
        {spacing > 0 && <MapScale spacing={spacing} cols={map.width} viewport={viewport} />}
      </div>
    </div>
  )
}

export default function Preview({ map, side, close }: {
  map: Scenario & { settlement?: Settlement }
  side: Side
  close: () => void
}) {
  const publicMap = useMemo(
    () => ({
      name: map.name,
      theater: map.theater,
      victoryTarget: map.victoryTarget,
      width: map.width,
      height: map.height,
      cells: map.cells,
      units: [],
    }),
    [map],
  )
  const east = map.theater === 'east'
  const weighted = !!map.victoryTarget
  const { scoreTarget, timeLimit } = resolveSettlement(map)
  const factions = factionFor(map)
  const { cities, score, bases, total } = useMemo(() => situation(map), [map])
  const citiesByPriority = useMemo(() =>
    [...cities].sort((a, b) => Number(!!b.hq) - Number(!!a.hq) || b.points - a.points || a.at - b.at),
  [cities])
  const blueObjectives = weighted ? score.blue : cities.filter((city) => city.owner === 'blue').length
  const redObjectives = weighted ? score.red : cities.filter((city) => city.owner === 'red').length
  const [center, setCenter] = useState<{ at: number; seq: number } | null>(null)

  return (
    <main className={'preview-screen' + (east ? ' preview-east' : '')}>
      <header className="preview-header">
        <button type="button" className="preview-back" onClick={close}>
          <ArrowLeft size={18} /> 返回大厅
        </button>
        <div className="preview-title">
          <span>战场预览 · {east ? '1914 年 8 月 17 日' : '1914.9.6'}</span>
          <h1>{map.name}</h1>
        </div>
        <div className="preview-sides" aria-label="交战双方">
          <div className={side === 'blue' ? 'is-player' : ''}>
            <b className="preview-flag preview-flag-blue" />
            {factions.blue}
          </div>
          <em>VS</em>
          <div className={side === 'red' ? 'is-player' : ''}>
            <b className="preview-flag preview-flag-red" />
            {factions.red}
          </div>
        </div>
      </header>
      <section className="preview-stage">
        <Board map={publicMap} side={side} selectedId={null} onCell={() => undefined} center={center} />
        <aside className={'preview-brief' + (weighted ? ' preview-brief-weighted' : '')}>
          <div className="preview-brief-kicker">
            <Target size={15} /> 作战简报
          </div>
          <p>
            {goalSummary(map)} {weighted ? '据点易手后立即重新计分。' : '每处据点计 1 分。'}
            实战部署由阵营视野揭示。
          </p>
          <dl>
            <div>
              <dt>战场规模</dt>
              <dd>
                {map.width} × {map.height} 格
              </dd>
            </div>
            <div>
              <dt>{east && cities.every((city) => city.terrain === 'town') ? '胜利点城市' : '关键据点'}</dt>
              <dd>{cities.length} 处{weighted && ` · 共 ${total} 分`}</dd>
            </div>
            {(weighted || scoreTarget > 0) && (
              <div>
                <dt>胜利门槛</dt>
                <dd>{scoreTarget ? scoreTarget + ' 分' : '分数线关闭'}</dd>
              </div>
            )}
            <div>
              <dt>整局时限</dt>
              <dd>{timeLimit ? timeLimit + ' 战场分钟' : '不限时'}</dd>
            </div>
            {weighted && bases.blue.length + bases.red.length > 0 && (
              <div>
                <dt>战略中枢</dt>
                <dd>{bases.blue.length + bases.red.length} 座</dd>
              </div>
            )}
            <div>
              <dt>{weighted ? factions.blue + '控制' : '我方控制'}</dt>
              <dd>{weighted ? `${blueObjectives} 分` : `${side === 'blue' ? blueObjectives : redObjectives} 处`}</dd>
            </div>
            <div>
              <dt>{weighted ? factions.red + '控制' : '敌方控制'}</dt>
              <dd>{weighted ? `${redObjectives} 分` : `${side === 'blue' ? redObjectives : blueObjectives} 处`}</dd>
            </div>
          </dl>
          {weighted && (
            <details className="preview-cities">
              <summary>{east ? '据点与中枢' : '查看胜利点'}</summary>
              <ul>
                {citiesByPriority.map((city) => (
                  <li key={city.at}>
                    <button type="button" onClick={() => setCenter((last) => ({ at: city.at, seq: (last?.seq ?? 0) + 1 }))}>
                      <span>{cityName(city, city.at)}{city.hq && <Landmark size={12} aria-label={factions[city.hq] + '战略中枢'} />}</span>
                      <small>{city.owner ? factions[city.owner] : '中立'} · {city.points} 分</small>
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </aside>
      </section>
    </main>
  )
}
