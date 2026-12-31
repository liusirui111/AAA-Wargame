import { useMemo, useState } from 'react'
import { CircleCheck, Eraser, Flag, Info, ListMinus, MapPin, Pencil, Route, Settings2, Target, TriangleAlert, Waves } from 'lucide-react'
import type { Kind, Scenario, Side, Terrain } from '../types'
import { factionNames, hasNations, kinds, maxUnits, readiness, redNations, terrains, type Tool } from './model'
import { bridgeOptions } from './bridgeCandidates'

interface Props {
  scenario: Scenario
  brush: Tool | { type: 'batchRemoval' }
  toggleRemoval: () => void
  choose: (next: Tool) => void
  deploying: boolean
  toggleDeployment: () => void
  locate: (at: number) => void
  rename: () => void
  rules: () => void
}

const swatches = {
  plain: <g stroke="#928a56" fill="none"><path d="M6 12l7-4 10 5-7 4z" fill="#d3c58b" /><path d="M9 13l7-4m-4 6 7-4m-4 5 7-4" /></g>,
  forest: <g fill="#617440" stroke="#3d4c2a"><circle cx="10" cy="14" r="4" /><circle cx="18" cy="14" r="4" /><circle cx="14" cy="9" r="4" fill="#859252" /></g>,
  hill: <g fill="none" stroke="#956635" transform="rotate(-25 14 12)"><ellipse cx="14" cy="12" rx="10" ry="6" fill="#d6b981" /><ellipse cx="14" cy="12" rx="7" ry="4" /><ellipse cx="14" cy="12" rx="4" ry="2" /></g>,
  river: <path d="M5 18Q9 10 14 12T23 6" stroke="#538c9d" strokeWidth="4.5" fill="none" />,
  bridge: <g><path d="M5 18Q9 10 14 12T23 6" stroke="#538c9d" strokeWidth="4.5" fill="none" /><path d="M8 6l12 12" stroke="#604627" strokeWidth="6" /><path d="M8 6l12 12" stroke="#f3deae" strokeWidth="3" strokeDasharray="1.5 1" /></g>,
  town: <path fill="#945638" stroke="#583827" d="M7 8h5v4H7zM14 6h5v5h-5zM10 14h4v4h-4zM16 13h5v4h-5z" />,
  trench: <path d="M5 14h4v-4h5v4h5v-4h4" fill="none" stroke="#6e5036" strokeWidth="2.4" />,
}

function Sample({ terrain }: { terrain: Terrain }) {
  return <svg viewBox="0 0 28 24" aria-hidden="true">
    <path d="M7 1h14l6 11-6 11H7L1 12Z" fill="#e7dbb9" stroke="#ac9b6e" />
    {swatches[terrain]}
  </svg>
}

function UnitSymbol({ side, kind }: { side: Side; kind: Kind }) {
  return <svg viewBox="0 0 28 24" aria-hidden="true">
    <rect x="2" y="4" width="24" height="16" rx="1" fill={side === 'blue' ? '#164a77' : '#9c3023'} stroke="#efdeae" />
    {kind === 'artillery' ? <circle cx="14" cy="12" r="3.5" fill="#fff8e3" /> :
      <path d={kind === 'infantry' ? 'M5 6h18v12H5zM5 18L23 6M5 6l18 12' : 'M5 6h18v12H5zM5 18L23 6'} stroke="#fff8e3" fill="none" />}
  </svg>
}

export function toolName(brush: Tool, scenario: Scenario) {
  const forces = factionNames(scenario)
  switch (brush.type) {
    case 'terrain': return brush.sea ? '绘制海面' : '绘制' + terrains[brush.terrain]
    case 'name': return '编辑地名'
    case 'road': return brush.enabled ? '铺设道路' : '移除道路'
    case 'objective': return brush.owner === null ? '移除据点' : (brush.redNation && hasNations(scenario) ? redNations[brush.redNation] : brush.owner ? forces[brush.owner] : '中立') + '据点'
    case 'objectiveSettings': return '据点设置'
    case 'unit': return (brush.redNation && hasNations(scenario) ? redNations[brush.redNation] : forces[brush.side]) + ' · ' + kinds[brush.kind]
    case 'removeUnit': return '移除部队'
  }
}

function toolHint(brush: Tool) {
  switch (brush.type) {
    case 'terrain':
      if (brush.sea) return '海面不可通行，不能铺路或设置据点。'
      if (brush.terrain === 'river') return '河流阻断通行。用桥梁替换一格河流，就能连接两岸。'
      if (brush.terrain === 'bridge') return '桥梁可供部队过河。在桥面和相邻格铺路，部队才能沿道路加速。'
      return '选好地形后点按格子。用平原擦除地形，可保留道路、地名和据点。'
    case 'name': return '点按格子填写地名，留空保存可移除地名。'
    case 'road': return '相邻道路自动相连。跨河时先架桥，再在桥面上铺路。'
    case 'objective': return '点按空格设置据点，点按已有据点可改归属。开局时驻军会占领所在据点。'
    case 'objectiveSettings': return '点按已有据点，可设置归属和城镇等级，胜利点模式可设置分值与中枢。'
    case 'unit': return '先选阵营和兵种，再点空格部署。每格限一支部队。'
    case 'removeUnit': return '点按军标所在格即可移除部队，保留此格的据点和地名。'
  }
}

export default function Tools({ scenario, brush, choose, locate, rename, rules, deploying, toggleDeployment, toggleRemoval }: Props) {
  const [side, setSide] = useState<Side>('blue')
  const [redNation, setRedNation] = useState<keyof typeof redNations>('germany')
  const national = hasNations(scenario)
  const chooseNation = national && ((brush.type === 'unit' && brush.side === 'red') ||
    (brush.type === 'objective' && brush.owner === 'red')) && <div className="editor-options editor-pair">
    {(['germany', 'austria'] as const).map(nation => <button key={nation} aria-pressed={brush.redNation === nation}
      onClick={() => { setRedNation(nation); choose({ ...brush, redNation: nation }) }}>{redNations[nation]}</button>)}
  </div>
  const [kind, setKind] = useState<Kind>('infantry')
  const status = useMemo(() => readiness(scenario), [scenario])
  const isolation = 'isolation' in status ? status.isolation : undefined
  // 游标只属于本次连通检查。编辑、撤销和重做都会得到新的位置列表。
  const [cursor, setCursor] = useState<{ locations: number[]; index: number }>()
  const index = cursor && cursor.locations === isolation?.locations ? cursor.index : -1
  const current = Math.max(0, index)
  const target = isolation?.locations[current]
  const bridge = useMemo(() => target === undefined ? undefined : bridgeOptions(scenario, target)[0], [scenario, target])
  function locateNext() {
    if (!isolation) return
    const { locations } = isolation
    const next = (index + 1) % locations.length
    setCursor({ locations, index: next })
    locate(locations[next])
  }
  const { blue, red, objectives, problem } = status
  const forces = factionNames(scenario)
  const panel = brush.type === 'name' ? 'terrain' : brush.type === 'removeUnit' || brush.type === 'batchRemoval' ? 'unit' :
    brush.type === 'objectiveSettings' ? 'objective' : brush.type
  const deploy = (s: Side, k: Kind) => {
    setSide(s)
    setKind(k)
    choose({ type: 'unit', side: s, kind: k, redNation: national && s === 'red' ? redNation : undefined })
  }
  return (
    <aside className="editor-tools" aria-label="绘图工具">
      <div className="editor-map-info">
        <button type="button" onClick={rename} title={'修改地图名称 · ' + scenario.name} aria-label="修改地图名称">
          <span>{scenario.name}</span><Pencil />
        </button>
        <div className="editor-map-settings">
          <span>{scenario.width} × {scenario.height} 格</span>
          <button type="button" className="editor-rules-button" onClick={rules}><Target />胜利规则</button>
        </div>
      </div>
      <div className="editor-tabs">
        <button aria-pressed={panel === 'terrain'} onClick={() => choose({ type: 'terrain', terrain: 'plain' })}>地形</button>
        <button aria-pressed={panel === 'road'} onClick={() => choose({ type: 'road', enabled: true })}>道路</button>
        <button aria-pressed={panel === 'objective'} onClick={() => choose({ type: 'objective', owner: '' })}>据点</button>
        <button aria-pressed={panel === 'unit'} onClick={() => deploy(side, kind)}>部队</button>
      </div>
      <div className="editor-palettes" data-panel={panel}>
        <section data-active={panel === 'terrain'}>
          <h2>地形与地名</h2>
          <div className="editor-options editor-samples editor-terrain-options">
            {(Object.keys(terrains) as Terrain[]).map(key =>
              <button key={key} aria-pressed={brush.type === 'terrain' && brush.terrain === key && !brush.sea}
                onClick={() => choose({ type: 'terrain', terrain: key })}>
                <Sample terrain={key} />{terrains[key]}
              </button>)}
            <button aria-pressed={brush.type === 'name'} onClick={() => choose({ type: 'name', name: '' })}><MapPin />地名</button>
            <button aria-pressed={brush.type === 'terrain' && !!brush.sea}
              onClick={() => choose({ type: 'terrain', terrain: 'river', sea: true })}><Waves />海面</button>
          </div>
        </section>
        <section data-active={panel === 'road'}>
          <h2>道路</h2>
          <div className="editor-options editor-pair">
            <button aria-pressed={brush.type === 'road' && brush.enabled} onClick={() => choose({ type: 'road', enabled: true })}><Route />铺设道路</button>
            <button aria-pressed={brush.type === 'road' && !brush.enabled} onClick={() => choose({ type: 'road', enabled: false })}><Eraser />移除道路</button>
          </div>
        </section>
        <section data-active={panel === 'objective'}>
          <h2>据点归属<small>{objectives} 个据点</small></h2>
          <div className="editor-options editor-samples">
            {(['', 'blue', 'red'] as const).map(owner =>
              <button key={owner} aria-pressed={brush.type === 'objective' && brush.owner === owner}
                aria-label={(owner ? forces[owner] : '中立') + '据点'} onClick={() => choose({ type: 'objective', owner, redNation: national && owner === 'red' ? redNation : undefined })}>
                <Flag data-side={owner} />{owner ? forces[owner] : '中立'}
              </button>)}
            <button aria-label="移除据点" aria-pressed={brush.type === 'objective' && brush.owner === null}
              onClick={() => choose({ type: 'objective', owner: null })}><Eraser />移除</button>
          </div>
          {brush.type === 'objective' && chooseNation}
          <div className="editor-options editor-point-settings">
            <button type="button" aria-pressed={brush.type === 'objectiveSettings'} onClick={() => choose({ type: 'objectiveSettings' })}>
              <Settings2 />{scenario.victoryTarget ? '设置分值与中枢、城镇等级' : '设置归属与城镇等级'}
            </button>
          </div>
        </section>
        <section data-active={panel === 'unit'}>
          <h2>部队部署<small>{scenario.units.length} / {maxUnits} 支</small></h2>
          <div className="editor-options editor-pair editor-factions">
            {(['blue', 'red'] as const).map(s =>
              <button key={s} data-side={s} aria-pressed={brush.type !== 'batchRemoval' && s === side} onClick={() => deploy(s, kind)}>
                <i />{forces[s]} <b>{s === 'blue' ? blue : red}</b>
              </button>)}
            <button type="button" aria-pressed={deploying} onClick={() => {
              if (brush.type !== 'unit') deploy(side, kind)
              toggleDeployment()
            }}>沿线部署</button>
          </div>
          {brush.type === 'unit' && chooseNation}
          <div className="editor-options editor-samples editor-unit-options">
            {(Object.keys(kinds) as Kind[]).map(k =>
              <button key={k} aria-pressed={brush.type === 'unit' && brush.kind === k} onClick={() => deploy(side, k)}>
                <UnitSymbol side={side} kind={k} />{kinds[k]}
              </button>)}
            <button aria-label="移除部队" aria-pressed={brush.type === 'removeUnit'} onClick={() => choose({ type: 'removeUnit' })}>
              <Eraser />移除
            </button>
            <button type="button" aria-pressed={brush.type === 'batchRemoval'} onClick={toggleRemoval}>
              <ListMinus />批量移除
            </button>
          </div>
        </section>
        <p className="editor-tip"><Info />{deploying ? '两次点格确定起止，金边为部署格，红边为跳过格。拖动平移，Esc 取消。' :
          brush.type === 'batchRemoval' ? '点选部队，金边标出所选单位。再次点选可取消，Esc 退出。地形和据点保留。' : toolHint(brush)}</p>
      </div>
      <div className="editor-readiness" role="status" data-bridge={!!bridge}>
        {isolation && target !== undefined ? (
          <button type="button" className="editor-locate" onClick={locateNext}
            title={`共 ${isolation.units + isolation.objectives} 项与首支部队不通。驻军和据点分别计数，同格只定位一次。`}>
            <TriangleAlert />
            <span>
              未连通 · 部队{isolation.units} 据点{isolation.objectives}<br />
              {current + 1}/{isolation.locations.length} 处 · {target % scenario.width + 1} 列 {Math.floor(target / scenario.width) + 1} 行
            </span>
            <b>{index >= 0 && isolation.locations.length > 1 ? '下一处' : '定位'}</b>
          </button>
        ) : problem ? <><TriangleAlert />{problem}</> :
          <><CircleCheck />可开局 · {objectives} 个据点 · {scenario.units.length} 支部队</>}
        {bridge && (
          <button type="button" className="editor-bridge-site" title="仅定位河格，选用桥梁画笔后点按该格架桥"
            onClick={() => locate(bridge.at)}>
            <MapPin />
            <span>
              定位建议桥位 · {bridge.at % scenario.width + 1} 列 {Math.floor(bridge.at / scenario.width) + 1} 行
              <small>{bridge.connectsAll ? '可接通全部部队和据点' : '仅保证接通当前目标'}</small>
            </span>
          </button>
        )}
      </div>
    </aside>
  )
}
