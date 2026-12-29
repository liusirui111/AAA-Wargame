import { useEffect, useState } from 'react'
import { Modal, clock, day } from './common'
import { factionFor, sectorsFor } from './victory'
import type { Side, State } from './types'
import './Casualties.css'

type Props = {
  state: State
  side: Side
  result?: boolean
}

export function Casualties({ state, side, result = false }: Props) {
  const [open, setOpen] = useState(false)
  const names = factionFor(state)
  const since = state.casualtiesSince
  const sectorStart = state.sectorLossesSince
  const sectors = sectorsFor(state)
  const factions: Side[] = [side, side === 'blue' ? 'red' : 'blue']
  useEffect(() => {
    if (state.winner) setOpen(false)
  }, [state.winner])

  const summary = (
    <section className="loss-report" aria-label="累计战损">
      <table>
        <thead>
          <tr><th scope="col">累计战损</th><th scope="col">兵力损失</th><th scope="col">被歼部队</th></tr>
        </thead>
        <tbody>
          {factions.map((team) => {
            const hidden = team !== side && !state.winner
            const loss = hidden ? undefined : state.casualties?.[team]
            return (
              <tr key={team} data-team={team}>
                <th scope="row">{names[team]}{team === side && <small>我方</small>}</th>
                {loss ? (
                  <><td>{loss.hp} 点</td><td>{loss.units} 支</td></>
                ) : (
                  <td colSpan={2} className="loss-status">{hidden ? '战后揭晓' : '暂无记录'}</td>
                )}
              </tr>
            )
          })}
        </tbody>
      </table>
      <div>兵力按实际损失点数累计，补员不抵扣。被歼只计整支覆没的部队。</div>
      {since !== undefined && (
        <div className="loss-since">旧档自 {day(since, state.theater)} {clock(since)} 载入时起统计。</div>
      )}
      <details className="sector-losses">
        <summary>分战区战损</summary>
        <p>按受损当刻所在战区统计，与军团归属无关。计入友伤，补员不抵扣。</p>
        {sectorStart !== undefined && (
          <p className="loss-since">战区记录从第 {sectorStart} 战场分钟起算，此前损失无法分区。</p>
        )}
        <table aria-label="各战区兵力损失与被歼部队">
          <thead><tr><th scope="col">阵营</th>
            {sectors.map(name => <th scope="col" key={name}>{name}</th>)}
          </tr></thead>
          <tbody>{factions.map(team => {
            const hidden = team !== side && !state.winner
            const rows = hidden ? undefined : state.sectorLosses?.[team]
            return <tr key={team} data-team={team}>
              <th scope="row">{names[team]}{team === side && <small>我方</small>}</th>
              {rows?.length === 3 ? rows.map((loss, index) =>
                <td key={sectors[index]}><span>{loss.hp} 点</span><span>{loss.units} 支</span></td>
              ) : <td colSpan={3} className="loss-status">{hidden ? '战后揭晓' : '暂无分区记录'}</td>}
            </tr>
          })}</tbody>
        </table>
        <p>上行为兵力损失，下行为整支被歼数量。</p>
      </details>
    </section>
  )

  if (result) return summary
  return (
    <>
      <button type="button" className="loss-trigger" aria-haspopup="dialog"
        aria-expanded={open} onClick={() => setOpen(true)}>战损</button>
      {open && <Modal title="战损详情" close={() => setOpen(false)}>{summary}</Modal>}
    </>
  )
}
