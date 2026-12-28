import { Check, ChevronRight, Flag, Swords } from 'lucide-react'
import { Modal } from './common'
import { easternFront } from './east'
import type { Scenario, Terrain } from './types'
import { situation } from './victory'
import './atlas.css'

const inks: Record<Terrain, string> = {
  plain: '#d7c599',
  hill: '#b49767',
  forest: '#7e8b5a',
  trench: '#8a694c',
  town: '#a07451',
  river: '#6095a8',
  bridge: '#568b9a',
}
const fronts = ['西线大会战', '渡河争夺', '山地遭遇', '多线会战', '陆战教学 · 步炮协同', '本机地图', '1914 · 东线战场']
function Chart({ map: m }: { map: Scenario }) {
  const pos = (i: number) => [
    (i % m.width) + 0.5 + (Math.floor(i / m.width) % 2) * 0.5,
    0.6 + Math.floor(i / m.width) * 0.866,
  ]
  const terrain = new Map<string, string[]>()
  m.cells.forEach((cell, i) => {
    const [x, y] = pos(i)
    const ink = cell.sea ? '#345c70' : inks[cell.terrain]
    const tile = `M${x},${(y - .59).toFixed(3)} l.52 .30 v.58 l-.52 .30 -.52 -.30 v-.58Z`
    const path = terrain.get(ink)
    if (path) path.push(tile)
    else terrain.set(ink, [tile])
  })
  return (
    <svg
      className="operational-chart"
      viewBox={`0 0 ${m.width + 0.5} ${m.height * 0.866 + 0.3}`}
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
    >
      {Array.from(terrain, ([ink, tiles]) => (
        <path key={ink} d={tiles.join('')} fill={ink} stroke="#755a3030" strokeWidth=".022" />
      ))}
      {m.cells.map((c, i) => {
        const [x, y] = pos(i)
        return c.objective ? (
          <circle
            key={i}
            cx={x}
            cy={y}
            r={m.width > 50 ? 1.1 : 0.37}
            fill={c.owner === 'blue' ? '#235582' : c.owner === 'red' ? '#98372c' : '#a47414'}
            stroke="#fff1c6"
            strokeWidth=".12"
          />
        ) : null
      })}
    </svg>
  )
}
export default function Atlas({
  maps,
  active,
  choose,
  close,
}: {
  maps: (Scenario | null)[]
  active: number
  choose: (n: number) => void
  close: () => void
}) {
  return (
    <Modal large title="选择战役" close={close}>
      <div className="operation-list">
        {maps.map((map, i) => {
          if (!map) return null
          const east = map === easternFront
          const { bases, cities } = situation(map)
          const heads = bases.blue.length + bases.red.length
          return <button key={i} onClick={() => choose(i)} aria-pressed={i === active} className={east ? 'operation-east' : undefined}>
            {east
              ? <img className="operational-chart" src="./east-cover.png" alt="" />
              : <Chart map={map} />}
            <div className="operation-text">
              <small>
                0{i + 1} / {fronts[i]}
              </small>
              <h3>{map.name}</h3>
              <p>
                <span>{map.width}×{map.height}</span>
                <span><Flag size={13} />{cities.length} {east ? '座城市' : '个据点'}</span>
                {map.victoryTarget ? (
                  <span>{map.victoryTarget} 分取胜{heads > 0 ? ` · ${heads} 座中枢` : ''}</span>
                ) : (
                  <span><Swords size={13} />{map.units.length} 支部队</span>
                )}
              </p>
            </div>
            {i === active ? <Check /> : <ChevronRight />}
          </button>
        })}
      </div>
    </Modal>
  )
}
