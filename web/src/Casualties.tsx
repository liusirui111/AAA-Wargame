import { Fragment, useEffect, useState } from 'react'
import { Modal, clock, day, kinds } from './common'
import { factionFor, sectorsFor } from './victory'
import { appendLossSample, recentLoss, type LossWindow } from './map/replayLoss'
import type { Side, State } from './types'
import './Casualties.css'

const kindNames = [kinds.infantry, kinds.cavalry, kinds.artillery]

type Props = {
  state: State
  side: Side
  result?: boolean
}

function RecentLoss({ state, side, frames }: Props & { frames: LossWindow }) {
  const loss = recentLoss(frames, state, side)
  if (!loss) return <div className="recent-loss">我方近 60 战场分钟内记录不足，暂无法计算战损。</div>
  const start = state.minute - loss.elapsed
  const from = day(start, state.theater)
  const to = day(state.minute, state.theater)
  return (
    <section className="recent-loss" aria-label="我方近期战损">
      <strong>我方近 {loss.elapsed} 战场分钟</strong>
      <span>损失 {loss.hp} 点 · 被歼 {loss.units} 支</span>
      <div>
        {from} {clock(start)} → {from !== to && to + ' '}{clock(state.minute)}
        {loss.elapsed < 60 && ' · 仅计近 60 分钟内可核算的时段'}
      </div>
    </section>
  )
}

export function Casualties({ state, side, result = false }: Props) {
  // 战场按房间、席位与阵营重建。详情关闭时仍采样，结算副本不另记。
  const [history, setHistory] = useState<LossWindow>([])
  const frames = result ? history : appendLossSample(history, state, side)
  if (frames !== history) setHistory(frames)
  const [open, setOpen] = useState(false)
  const names = factionFor(state)
  const since = state.casualtiesSince
  const attritionStart = state.attritionLossesSince ?? 0
  const sectorStart = state.sectorLossesSince
  const kindStart = state.kindLossesSince
  const periodNote = '统计时段不同，分项合计可能小于总计。'
  const sectors = sectorsFor(state)
  const factions: Side[] = [side, side === 'blue' ? 'red' : 'blue']
  useEffect(() => {
    if (state.winner) setOpen(false)
  }, [state.winner])

  const hasAttrition = factions.some(team =>
    (team === side || !!state.winner) && state.attritionLosses?.[team] != null
  )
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
            const dropped = hidden ? undefined : state.attritionLosses?.[team]
            return (
              <Fragment key={team}>
                <tr data-team={team}>
                  <th scope="row">{names[team]}{team === side && <small>我方</small>}</th>
                  {loss ? (
                    <><td>{loss.hp} 点</td><td>{loss.units} 支</td></>
                  ) : (
                    <td colSpan={2} className="loss-status">{hidden ? '战后揭晓' : '暂无记录'}</td>
                  )}
                </tr>
                {team === 'red' && !hidden && (['germany', 'austria'] as const).map(nation => {
                  const row = state.nationLosses?.[nation]
                  return row && <tr key={nation} className="loss-status">
                    <th scope="row"><small>其中{nation === 'germany' ? '德国' : '奥匈'}</small></th>
                    <td>{row.hp} 点</td><td>{row.units} 支</td>
                  </tr>
                })}
                {hasAttrition && !hidden && (
                  <tr className="loss-status">
                    <th scope="row"><small>其中溃退掉队</small></th>
                    {dropped ? (
                      <><td>{dropped.hp} 点</td><td>{dropped.units} 支</td></>
                    ) : <td colSpan={2} className="loss-status">暂无掉队记录</td>}
                  </tr>
                )}
              </Fragment>
            )
          })}
        </tbody>
      </table>
      {open && !result && <RecentLoss state={state} side={side} frames={frames} />}
      <div>兵力按实际损失点数累计，补员不冲销。被歼只计整支覆没的部队，溃退不算被歼。</div>
      {since !== undefined && (
        <div className="loss-since">旧档自 {day(since, state.theater)} {clock(since)} 载入时起统计。</div>
      )}
      {hasAttrition && <div className="loss-since">
        掉队已计入总战损，最后 1 点兵力因掉队耗尽才计为整支覆没。
        {attritionStart > 0 ? `从第 ${attritionStart} 战场分钟起统计，此前掉队损失无法区分。` : '从开局起统计。'}
      </div>}
      <details className="sector-losses">
        <summary>分战区战损</summary>
        <p>按受损当刻所在战区统计，与军团归属无关。计入友伤，补员不抵扣。</p>
        {sectorStart !== undefined && sectorStart > 0 && (
          <p className="loss-since">战区记录从第 {sectorStart} 战场分钟起算，此前损失无法分区。{sectorStart !== (since ?? 0) && periodNote}</p>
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
      {result && state.winner && (
        <details className="kind-losses" onToggle={e => {
          if (e.currentTarget.open) e.currentTarget.scrollIntoView({ block: 'start' })
        }}>
          <summary>分兵种战损</summary>
          {kindStart !== undefined && kindStart > 0 && (
            <p className="loss-since">从第 {kindStart} 战场分钟起统计，此前损失未按兵种记录。{kindStart !== (since ?? 0) && periodNote}</p>
          )}
          {factions.map(team => {
            const rows = state.kindLosses?.[team]
            const recorded = rows?.length === 3 && rows.every(loss =>
              Number.isSafeInteger(loss?.hp) && loss.hp >= 0 &&
              Number.isSafeInteger(loss?.units) && loss.units >= 0)
            return (
              <table key={team} data-team={team}>
                <caption>{names[team]}{team === side && <small>我方</small>}</caption>
                <thead><tr>
                  <th scope="col">兵种</th><th scope="col">兵力损失</th><th scope="col">被歼部队</th>
                </tr></thead>
                <tbody>
                  {recorded ? rows.map((loss, index) => (
                    <tr key={kindNames[index]}>
                      <th scope="row">{kindNames[index]}</th>
                      <td>{loss.hp} 点</td><td>{loss.units} 支</td>
                    </tr>
                  )) : <tr><td className="loss-status" colSpan={3}>暂无分兵种记录</td></tr>}
                </tbody>
              </table>
            )
          })}
        </details>
      )}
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
