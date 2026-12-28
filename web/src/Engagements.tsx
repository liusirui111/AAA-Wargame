import { ArrowUpRight, Crosshair, LocateFixed, ShieldAlert, Swords, TimerReset } from 'lucide-react'
import { coords, grounds, kinds } from './common'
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
            <button className="engagement-title" onClick={() => locate(at)}>
              <Crosshair size={15} />
              <b>{c.name || grounds[c.terrain] + ' ' + coords(at, s.width)}</b>
              <span>
                {enemy ? '敌' + kinds[enemy.kind] : ''} <ArrowUpRight size={14} />
              </span>
            </button>
            <div className="engagement-line">
              <span>
                正面 {used} / {width}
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
