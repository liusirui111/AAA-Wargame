import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Calculator, Crosshair, LocateFixed, ShieldAlert, Swords, TimerReset } from 'lucide-react'
import { clock, coords, day, grounds, kinds, Modal } from './common'
import type { Army, BattleInfo, Side, State, Unit } from './types'
import { distance } from './map/observation'
import './engagements.css'

export function sectorsOfFire(s: State, side: Side) {
  const targets = new Map<number, { unit: Unit; fire: BattleInfo }[]>()
  for (const fire of s.battles ?? []) {
    const unit = s.units.find((u) => u.side === side && u.id === fire.unitId)
    if (!unit || !s.visible?.[fire.at]) continue
    const shooters = targets.get(fire.at) ?? []
    shooters.push({ unit, fire })
    targets.set(fire.at, shooters)
  }
  return [...targets.entries()].sort((a, b) => b[1].length - a[1].length || a[0] - b[0])
}

type CombatProps = { s: State; side: Side; locate: (at: number) => void }
type Volley = {
  key: string
  at: number
  minute: number
  reports: NonNullable<State['events']>
}

// 只使用服务端下发的本方计算记录。同一分钟同一落点的直射归在一起，不按附近敌军推断来火。
function combatRounds(s: State) {
  const rounds = new Map<string, Volley>()
  for (const event of s.events ?? []) {
    const { at, minute, calc } = event
    if (at == null || !calc?.trim()) continue
    const key = minute + '/' + at
    const round: Volley = rounds.get(key) ?? { key, at, minute, reports: [] }
    round.reports.push(event)
    rounds.set(key, round)
  }
  return [...rounds.values()].reverse()
}

function place(s: State, at: number) {
  const cell = s.cells[at]
  return (cell.name || grounds[cell.terrain]) + ' ' + coords(at, s.width)
}

function useCombatReports({ s, side, locate }: CombatProps) {
  const rounds = combatRounds(s)
  // 推演继续时保留正在阅读的那一轮，避免滚动战报挤走详情或跳到下一次齐射。
  const [selected, select] = useState<{ at: number; round?: Volley } | null>(null)
  const open = (at: number, round = rounds.find((r) => r.at === at)) => select({ at, round })
  const close = () => select(null)
  const at = selected?.at
  const round = selected && (selected.round ?? rounds.find((r) => r.at === at))
  const forecast = at == null ? [] : sectorsOfFire(s, side).find(([target]) => target === at)?.[1] ?? []
  const choices = selected ? rounds.filter((r) => r.key !== round?.key) : []
  if (round) choices.unshift(round)
  const detail = at != null && createPortal(
    <Modal title="交战计算" close={close}>
      <div className="combat-sheet">
        <div className="combat-place">
          <strong>{place(s, at)}</strong>
          <button type="button" onClick={() => { close(); locate(at) }}>
            <LocateFixed size={15} /> 定位此格
          </button>
        </div>
        {choices.length > 0 && (
          <select aria-label="按战场分钟和坐标查看实算" value={round?.key ?? ''}
            onChange={(e) => {
              const next = choices.find((r) => r.key === e.target.value)!
              select({ at: next.at, round: next })
            }}>
            {!round && <option value="" disabled>查看其他地点的实算</option>}
            {choices.map((r) => (
              <option key={r.key} value={r.key}>
                第 {r.minute} 分 · {clock(r.minute)}　{place(s, r.at)}　{r.reports.length} 条
              </option>
            ))}
          </select>
        )}
        {round ? (
          <section className="combat-actual">
            <h3>战报实算 <small>{day(round.minute, s.theater)} {clock(round.minute)} · 第 {round.minute} 分</small></h3>
            {round.reports.map((event, i) => (
              <article key={i}>
                <b>{event.from == null ? '己方受击' : '己方直射 · ' + coords(event.from, s.width) + ' → ' + coords(at, s.width)}</b>
                <strong>{event.text}</strong>
                <p>{event.calc}</p>
              </article>
            ))}
          </section>
        ) : <p>此格暂无实算战报。目视直射每 5 个战场分钟结算一次。</p>}
        {forecast.length > 0 && (
          <section className="combat-forecast">
            <h3>当前预判 <small>第 {s.minute} 分 · 战术火力修正</small></h3>
            {forecast.map(({ unit, fire }) => (
              <div key={unit.id}>
                <span>{unit.name}
                  <small>
                    组织 {100 - (unit.disruption ?? 0)} · 补给 {unit.supply}
                    {fire.flank && ' · 夹击 +20%'}{fire.combined && ' · 步炮协同 +15%'}
                    {fire.supporting && ' · 超宽 ×45%'}
                  </small>
                </span>
                <b>{fire.power}%</b>
              </div>
            ))}
            <p>百分比只表示当前射击效率。实际战损以结算时的兵力、士气、补给和防护等条件为准。</p>
          </section>
        )}
      </div>
    </Modal>, document.body,
  )
  return { rounds, open, detail }
}

export function CombatBubbleLayer(props: CombatProps) {
  const { s } = props
  const { rounds, open, detail } = useCombatReports(props)
  const latest = rounds[0]
  const target = latest?.at ?? sectorsOfFire(s, props.side)[0]?.[0]
  return (
    <>
      {target != null && (
        <button type="button" className="combat-bubble" aria-haspopup="dialog"
          title={place(s, target) + ' · 查看交战计算'} onClick={() => open(target)}>
          <Swords size={15} />
          {latest ? '交战实算' : '交战预判'}
          <span>{latest ? clock(latest.minute) : coords(target, s.width)}</span>
        </button>
      )}
      {detail}
    </>
  )
}

export function Engagements({
  s,
  side,
  inspect,
  locate,
  army,
  concentrate,
  busy,
}: {
  s: State
  side: Side
  inspect: (u: Unit) => void
  locate: (at: number) => void
  army?: Army
  concentrate: (at: number) => void
  busy: boolean
}) {
  const sectors = sectorsOfFire(s, side)
  const { rounds, open, detail } = useCombatReports({ s, side, locate })
  const regroup = s.units.filter((u) => u.side === side && u.regroupUntil)
  const ready = army
    ? s.units.filter(
        (u) =>
          u.side === side &&
          army.members.includes(u.id) &&
          !army.manual?.includes(u.id) &&
          !u.regroupUntil &&
          u.stance !== 'withdraw' &&
          u.stance !== 'barrage',
      )
    : []
  const targets = s.units.filter(
    (u) =>
      u.side !== side &&
      s.visible?.[u.at] &&
      ready.some((v) => distance(u.at, v.at, s.width) <= (v.kind === 'artillery' ? 3 : 1)),
  )
  return (
    <div className="engagements">
      <header>
        <Swords size={16} /> 交战详情 <small>按 Z 轮看战场</small>
      </header>
      {detail}
      {rounds.length > 0 && (
        <div className="combat-history">
          <b>近期实算</b>
          {rounds.slice(0, 3).map((round) => (
            <button key={round.key} type="button" aria-haspopup="dialog"
              onClick={() => open(round.at, round)}>
              <span>{clock(round.minute)}</span>
              <strong>{place(s, round.at)}</strong>
              <small>{round.reports.length} 条</small>
            </button>
          ))}
        </div>
      )}
      {army && targets.length > 0 && (
        <div className="priority-targets">
          <div>
            <b>第 {army.id} 集团军 · 集火</b>
            <small>Ctrl + 右键</small>
          </div>
          <div className="priority-options">
            {targets.map((u) => {
              const name = s.cells[u.at].name || kinds[u.kind] + ' ' + coords(u.at, s.width)
              const selected = army.fireAt === u.at
              return (
                <button
                  type="button"
                  key={u.at}
                  disabled={busy}
                  aria-pressed={selected}
                  title={selected ? '恢复自动选敌' : '射程内成员优先攻击此格，失去目视后解除'}
                  aria-label={selected ? '取消集火' : '集火 ' + name}
                  onClick={() => concentrate(u.at)}
                >
                  <Crosshair size={13} />
                  {name}
                  {selected ? ' ×' : ''}
                </button>
              )
            })}
          </div>
          <small>
            {army.fireAt != null
              ? '优先打击标记格 · 再点取消，失去目视自动解除'
              : '仅射程内成员转火，保留当前计划'}
          </small>
        </div>
      )}
      {!sectors.length && (
        <div className="quiet-line">
          <b>暂无目视射击目标</b>
          <p>步骑兵贴近敌军，炮兵在三格内直射。让两路步骑从不同方向夹击同一目标，炮兵在后方支援。</p>
          <button
            onClick={() => {
              const bridge = s.cells.findIndex((c) => c.terrain === 'bridge' && c.objective)
              const goal = bridge >= 0 ? bridge : s.cells.findIndex((c) => c.objective)
              if (goal >= 0) locate(goal)
            }}
          >
            <LocateFixed size={14} />
            查看要地
          </button>
        </div>
      )}
      {sectors.map(([at, group]) => {
        const c = s.cells[at]
        const enemy = s.units.find((u) => u.side !== side && u.at === at)
        const count = group.filter((g) => g.unit.kind !== 'artillery').length
        const width = group[0].fire.width
        const used = Math.min(width, count)
        const supporting = count - used
        return (
          <section className="firefight" key={at}>
            <div className="combat-target">
              <button type="button" className="engagement-title" onClick={() => open(at)} aria-haspopup="dialog">
                <Calculator size={15} />
                <b>{c.name || grounds[c.terrain] + ' ' + coords(at, s.width)}</b>
                <span>{enemy ? '敌' + kinds[enemy.kind] + ' · ' : ''}查看计算</span>
              </button>
              <button type="button" aria-label={'定位 ' + place(s, at)} onClick={() => locate(at)}>
                <LocateFixed size={16} />
              </button>
            </div>
            <div className="engagement-line">
              <span>
                预判 · 正面 {used} / {width}
              </span>
              <div className="front-slots">
                {Array.from({ length: width }, (_, i) => (
                  <i key={i} data-filled={i < used} />
                ))}
              </div>
              <span>{supporting ? '超宽 ' + supporting + ' 支' : grounds[c.terrain]}</span>
            </div>
            <div className="modifiers">
              {group.some((g) => g.fire.flank) && <em>夹击 +20%</em>}
              {group.some((g) => g.fire.combined) && <em>步炮协同 +15%</em>}
              {supporting > 0 && <em className="narrow">超宽支援 ×45%</em>}
            </div>
            {group.map(({ unit, fire }) => (
              <button className="fire-source" key={unit.id} onClick={() => inspect(unit)}>
                <div>
                  <strong>{unit.name}</strong>
                  <small>
                    {fire.supporting ? '支援' : unit.kind === 'artillery' ? '炮击' : '一线'} · 组织{' '}
                    {100 - (unit.disruption ?? 0)} · 补给 {unit.supply}
                  </small>
                </div>
                <b data-down={fire.power < 100}>{fire.power}%</b>
              </button>
            ))}
          </section>
        )
      })}
      {regroup.length > 0 && (
        <div className="regroup-list">
          <h4>
            <ShieldAlert size={14} /> 后撤与重整
          </h4>
          {regroup.map((u) => (
            <button key={u.id} onClick={() => inspect(u)}>
              {u.name}
              <span>
                <TimerReset size={12} /> {u.regroupUntil! - s.minute} 分
              </span>
            </button>
          ))}
        </div>
      )}
      {sectors.length > 0 && (
        <p className="fire-legend">
          百分比为本轮战术火力修正。战损还取决于兵力、士气、补给、经验、将领和掩体。炮兵不占正面。步兵减员后可散开躲避部分集火，仍承受全部组织冲击。
        </p>
      )}
    </div>
  )
}
