import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Calculator, Crosshair, LocateFixed, ShieldAlert, Swords, TimerReset } from 'lucide-react'
import { clock, coords, day, grounds, kinds, Modal } from './common'
import type { Army, Side, State, Unit } from './types'
import { distance } from './map/observation'
import { combatRounds, fireKind, roundsAt, sectorsOfFire, type CombatPin, type Volley } from './map/combatSites'
import { combatWarnings } from './map/combatWarnings'
import { balanceReason, localBalance } from './map/localBalance'
import { unitReports } from './map/reportFilter'
import './engagements.css'

export { sectorsOfFire }

type CombatProps = { s: State; side: Side; locate: (at: number) => void }

// 只在本局本席保存最后查看的位置。本部筛选与全格实算各记一轮，换页签不丢失。
type Bookmark = { at: number; minute: number; identity: string; unitId?: string }
type Reading = { site?: Bookmark; unit?: Bookmark }
const ReadingContext = createContext<{
  reading: Reading
  remember: (mark: Bookmark) => void
} | null>(null)

export function CombatReading({ children }: { children: ReactNode }) {
  const [reading, setReading] = useState<Reading>({})
  function remember(mark: Bookmark) {
    setReading(prev => ({ ...prev, [mark.unitId === undefined ? 'site' : 'unit']: mark }))
  }
  return <ReadingContext.Provider value={{ reading, remember }}>{children}</ReadingContext.Provider>
}

// 分钟和格号只用于分组。同格同分钟若换了射手、实算或仅剩部分战报，不能替代原轮。
function identity(r: Volley) {
  return r.reports.map(e => JSON.stringify([e.category, e.unitId, e.from, e.text, e.calc, e.impact])).sort().join('\n')
}

function useReading(rounds: Volley[], unitId?: string) {
  const context = useContext(ReadingContext)
  const mark = unitId === undefined ? context?.reading.site : context?.reading.unit
  const last = mark?.unitId === unitId ? mark : undefined
  const previous = last && rounds.find(r =>
    r.at === last.at && r.minute === last.minute && identity(r) === last.identity)
  function remember(round: Volley) {
    context?.remember({ at: round.at, minute: round.minute, identity: identity(round), unitId })
  }
  return { last, previous, remember }
}

function expiredNotice(mark: Bookmark, s: State) {
  return <p role="status">上次查看的第 {mark.minute} 分 · {coords(mark.at, s.width)} 实算已移出近期战报。</p>
}

function reportTime(s: State, minute: number) {
  return day(minute, s.theater).slice(5) + ' ' + clock(minute)
}

function place(s: State, at: number) {
  const cell = s.cells[at]
  return (cell.name || grounds[cell.terrain]) + ' ' + coords(at, s.width)
}

const reportLabels = { direct: '己方直射', barrage: '区域炮击', hit: '己方受击' }

function knownEnemy(s: State, side: Side, at: number) {
  if (!s.visible?.[at]) return '当前无目视情报'
  const enemy = s.units.find((u) => u.side !== side && u.at === at)
  if (!enemy) return '本格未见敌军'
  const upper = Math.ceil(enemy.hp / 25) * 25
  return kinds[enemy.kind] + ' · 兵力约 ' + (upper - 24) + '–' + upper
}

function actualReports(s: State, round: Volley) {
  const at = round.at
  const hit = round.reports.find(e => e.impact)?.impact
  const shots = round.reports.filter(e => e.from != null)
  const guns = shots.filter(e => fireKind(e) === 'barrage').length
  return (
    <section className="combat-actual" key={identity(round)}>
      <h3>本轮战果 <small>{day(round.minute, s.theater)} {clock(round.minute)} · 第 {round.minute} 分</small></h3>
      {hit && <div className="impact-line">
        <strong>我方损失 {hit.before - hit.after} 点{!hit.after && ' · 被歼灭'}</strong>
        <span>兵力 {hit.before} → {hit.after}</span>
        {hit.after > 0 && <span>组织度 {hit.organization} → {hit.remaining}</span>}
        {hit.friendly && <span>含己方炮火波及</span>}
      </div>}
      {shots.length > 0 && <div className="shot-line">
        <strong>{[shots.length > guns && '我方直射 ' + (shots.length - guns) + ' 次', guns > 0 && '区域炮击 ' + guns + ' 次'].filter(Boolean).join(' · ')}</strong>
        <span>敌军损失未确认</span>
      </div>}
      {!hit && round.reports.filter(e => e.from == null).map((e,i) => <p key={i}>{e.text}</p>)}
      <details>
      <summary>查看伤害计算 · {round.reports.length} 条</summary>
      {round.reports.map((event, i) => (
        <article key={i}>
          <b>{reportLabels[fireKind(event)]}{event.from != null && ' · ' + coords(event.from, s.width) + ' → ' + coords(at, s.width)}</b>
          <strong>{event.text}</strong>
          <p>{event.calc}</p>
        </article>
      ))}
      {round.reports.some((r) => r.from != null) && <p>射击火力不等于敌军实际伤亡。敌军损失未获确认。</p>}
      </details>
    </section>
  )
}

function UnitHistory({ s, unit, locate }: { s: State; unit: Unit; locate: (at: number) => void }) {
  // 同格可能同时有友炮、直射和受击。先按明确编号筛选，再按分钟和落点分组。
  const rounds = combatRounds({ ...s, events: unitReports(s.events ?? [], unit.id) })
  const { last, previous, remember } = useReading(rounds, unit.id)
  const [current, setCurrent] = useState<Volley>()
  function open(round: Volley) {
    setCurrent(round)
    remember(round)
  }
  // 已打开的历史实算允许读完，不让滚动战报或其他同格部队替换它。
  const close = () => setCurrent(undefined)
  return <>
    <button type="button" className="report-unit" style={{ width: '100%' }} aria-haspopup="dialog"
      disabled={!rounds.length} onClick={() => open(previous ?? rounds[0])}>
      <span>{unit.name}</span>
      <b>{!rounds.length ? '暂无本部实算' : last && !previous ? '查看本部最新实算' : '本部近期交战'}</b>
    </button>
    {!current && last && !previous && expiredNotice(last, s)}
    {current && createPortal(
      <Modal title="本部近期交战" close={close}>
        <div className="combat-sheet">
          <div className="combat-place">
            <strong>{unit.name}</strong>
            <button type="button" onClick={() => { close(); locate(current.at) }}>
              <LocateFixed size={15} /> 定位此格
            </button>
          </div>
          <p>{place(s, current.at)}{!s.visible?.[current.at] && ' · 当前无目视情报'}</p>
          {last && !previous && expiredNotice(last, s)}
          {rounds.length > (previous ? 1 : 0) && (
            <select aria-label="选择本部交战记录" value={previous?.key ?? ''}
              onChange={e => open(rounds.find(r => r.key === e.target.value)!)}>
              {!previous && <option value="" disabled>正在阅读已移出的实算</option>}
              {rounds.map(r => (
                <option key={r.key} value={r.key}>
                  {reportTime(s, r.minute)} · 第 {r.minute} 分 · {place(s, r.at)} · {r.reports.map(report => reportLabels[fireKind(report)]).join('、')}
                </option>
              ))}
            </select>
          )}
          {actualReports(s, current)}
        </div>
      </Modal>, document.body,
    )}
  </>
}

function useCombatReports({ s, side, locate }: CombatProps) {
  const rounds = combatRounds(s)
  const { last, previous, remember } = useReading(rounds)
  // 推演继续时保留正在阅读的那一轮，避免滚动战报挤走详情或跳到下一次齐射。
  const [selected, select] = useState<{ at: number; round?: Volley } | null>(null)
  function open(at: number, requested?: Volley) {
    const round = requested ?? (last?.at === at ? previous : rounds.find(r => r.at === at))
    select({ at, round })
    if (round) remember(round)
  }
  const close = () => select(null)
  const at = selected?.at
  const round = selected?.round
  const expired = last && last.at === at && !previous ? last : undefined
  const sector = at == null ? undefined : sectorsOfFire(s, side).find(([target]) => target === at)
  const forecast = sector?.[1] ?? []
  const choices = at == null ? [] : roundsAt(rounds, at)
  const first = choices[0]
  // 只有预判时打开，首份战报到达后即固定这一轮。
  useEffect(() => {
    if (first && !round && !expired) open(first.at, first)
  }, [first?.key, round, expired])
  const defending = at == null ? undefined : s.units.find(u => u.at === at && u.side === side)
  const own = forecast.map(({ unit }) => unit)
  if (defending) own.push(defending)
  // 只关联仍在发射格、战报名号也相符的己方射手，避免把接替驻军当成上一轮的炮手。
  for (const event of round?.reports ?? []) {
    // 战报名号只认服务端明确记录的部队编号，旧记录缺号时不据名称或位置补认射手。
    if (event.category !== 'combat' || event.from == null || !event.unitId) continue
    const source = s.units.find(u => u.side === side && u.id === event.unitId && u.at === event.from)
    if (source && !own.includes(source)) own.push(source)
  }
  const balance = sector && localBalance(s, side, [sector]).get(sector[0])
  const strained = forecast.map(({unit}) => unit).filter(u => (u.disruption ?? 0) >= 60)
    .sort((a, b) => (b.disruption ?? 0) - (a.disruption ?? 0))[0]
  const detail = at != null && createPortal(
    <Modal title="交战详情" close={close}>
      <div className="combat-sheet">
        <div className="combat-place">
          <strong>{place(s, at)}</strong>
          <button type="button" onClick={() => { close(); locate(at) }}>
            <LocateFixed size={15} /> 定位此格
          </button>
        </div>
        {balance && <section className="strength-duel" data-tone={balance.tone}>
          <div><span>我方直射 · {balance.count} 支</span><span>敌军估计 · 本格</span></div>
          <div><b>{balance.own}</b><strong>{balance.label}</strong><b>{balance.low}–{balance.high}</b></div>
          <div className="strength-track" aria-hidden="true">
            <i style={{width: 100 * balance.own / (balance.own + balance.high) + '%'}} />
            <em style={{width: 100 * balance.own / (balance.own + balance.low) + '%'}} />
          </div>
          <small>当前兵力 · 第 {s.minute} 分 · 不代表胜率</small>
          {strained && <p className="combat-strain">{strained.name} 组织度仅剩 {100 - (strained.disruption ?? 0)}，注意轮换。</p>}
          <details>
            <summary>判断依据</summary>
            <p>{balanceReason(balance)}斜纹表示估计范围。这里只比较向本格直射的我军和本格敌军，未计入地形和周围援军。</p>
            {forecast.some(g => g.fire.flank) && <p>我军从不同方向夹击，参与夹击的部队火力提高 20%。</p>}
            {forecast.some(g => g.fire.combined) && <p>步炮协同作战，参与协同的部队火力提高 15%。</p>}
            {forecast.some(g => g.fire.supporting) && <p>正面已满，超出正面的部队只能发挥 45% 火力。可以尝试分兵攻击邻格。</p>}
          </details>
        </section>}
        {round ? actualReports(s, round) : !expired && <p>尚无战果。直射每 5 个战场分钟结算一次。</p>}
        <details className="combat-intel" open={!balance && !round}>
          <summary>当前参战部队{own.length > 0 && ' · 我方 ' + own.length + ' 支'}</summary>
          <h3>当前兵力 <small>第 {s.minute} 分 · 目视情报</small></h3>
          <div>
            <b>我方</b>
            <span>{own.length ? own.map((u) => (
              <span key={u.id}>{u.name} · {kinds[u.kind]} · 兵力 {u.hp}</span>
            )) : '当前无可确认的参战部队'}</span>
          </div>
          <div><b>敌方</b><span>{knownEnemy(s, side, at)}
            {round?.reports.some(r => fireKind(r) === 'hit') && <span>战报未确认来火部队</span>}
          </span></div>
        </details>
        {expired && expiredNotice(expired, s)}
        {choices.length > (expired ? 0 : 1) && (
          <select aria-label="按战场分钟和坐标查看实算" value={expired ? '' : round?.key ?? ''}
            onChange={(e) => {
              const next = choices.find((r) => r.key === e.target.value)!
              open(next.at, next)
            }}>
            {expired && <option value="" disabled>选择其他轮次</option>}
            {choices.map((r) => (
              <option key={r.key} value={r.key}>
                {reportTime(s, r.minute)} · 第 {r.minute} 分　{place(s, r.at)}　{r.reports.length} 条
              </option>
            ))}
          </select>
        )}
        {forecast.length > 0 && (
          <details className="combat-forecast">
            <summary>火力修正 · 组织与协同</summary>
            <h3>当前预判 <small>第 {s.minute} 分 · 战术火力修正</small></h3>
            {forecast.map(({ unit, fire }) => (
              <div key={unit.id}>
                <span>{unit.name}
                  <small>
                    正面宽度 {fire.width} · 组织 {100 - (unit.disruption ?? 0)} · 补给 {unit.supply}
                    {fire.flank && ' · 夹击 +20%'}{fire.combined && ' · 步炮协同 +15%'}
                    {fire.supporting && ' · 超宽 ×45%'}
                  </small>
                </span>
                <b>{fire.power}%</b>
              </div>
            ))}
            <p>百分比只表示当前射击效率。实际战损以结算时的兵力、士气、补给和防护等条件为准。</p>
          </details>
        )}
      </div>
    </Modal>, document.body,
  )
  return { rounds, open, detail, last, previous }
}

const pinIcons = { active: Swords, direct: Calculator, barrage: Crosshair, hit: ShieldAlert }

export function CombatBubbleLayer({ pins, ...props }: CombatProps & { pins: CombatPin[] }) {
  const { s } = props
  const { open, detail, rounds } = useCombatReports(props)
  const warnings = combatWarnings(s, props.side, pins)
  const balances = localBalance(s, props.side)
  return (
    <>
      <div className="combat-pins" onContextMenu={e => e.preventDefault()}
        onPointerDown={e => {
          // 右键下令、中键平移和组合键交给原地图处理。画布捕获后接管后续拖动与松键。
          if (e.button === 0 && !e.shiftKey && !e.ctrlKey) return
          const canvas = e.currentTarget.parentElement?.querySelector('canvas')
          canvas?.dispatchEvent(new PointerEvent('pointerdown', e.nativeEvent))
        }}
        onWheel={e => {
          const canvas = e.currentTarget.parentElement?.querySelector('canvas')
          canvas?.dispatchEvent(new WheelEvent('wheel', e.nativeEvent))
        }}>
        {pins.map(p => {
          if (!s.visible?.[p.at]) return null
          const Icon = pinIcons[p.kind]
          const balance = p.kind === 'active' ? balances.get(p.at) : undefined
          const lowest = warnings.get(p.at)
          const alert = lowest === undefined ? undefined : lowest <= 20 ? 'critical' : 'low'
          const status = p.kind === 'active' ? p.count + ' 支部队交战中' : reportLabels[p.kind] + ' · 第 ' + p.minute + ' 分'
          const title = place(s, p.at) + ' · ' + status + (balance ? ' · ' + balance.label : '') +
            (alert ? ' · 己方参战部队最低组织度 ' + lowest : '') + ' · 查看交战详情'
          return (
            <div key={p.at} className="combat-anchor" style={{ left: p.x, top: p.y }}>
              <i aria-hidden="true" style={{ width: Math.hypot(p.dx, p.dy), transform: 'rotate(' + Math.atan2(p.dy, p.dx) + 'rad)' }} />
              <button type="button" className="combat-pin" data-at={p.at} data-kind={p.kind}
                data-organization={alert} data-tone={balance?.tone}
                style={{ width: p.size, height: p.size }} aria-haspopup="dialog" aria-label={title} title={title}
                onClick={e => {
                  if (e.shiftKey || e.ctrlKey) return
                  // 带分钟的气泡打开标注的轮次，历史选择仍可从近期实算找回。
                  open(p.at, rounds.find(r => r.at === p.at && (p.kind === 'active' || r.minute === p.minute)))
                }}>
                {balance ? <b aria-hidden="true" style={{fontSize: p.size - 6}}>{balance.mark}</b>
                  : <Icon size={p.size - 8} strokeWidth={2.4} />}
              </button>
            </div>
          )
        })}
      </div>
      {detail}
    </>
  )
}

export function Engagements({
  selectedUnit,
  s,
  side,
  inspect,
  locate,
  army,
  concentrate,
  focusToken,
  staleFocus,
  busy,
}: {
  s: State
  side: Side
  selectedUnit?: Unit
  inspect: (u: Unit) => void
  locate: (at: number) => void
  army?: Army
  concentrate: (at: number) => void
  focusToken: object
  staleFocus: () => void
  busy: boolean
}) {
  const sectors = sectorsOfFire(s, side)
  const balances = localBalance(s, side, sectors)
  const { rounds, open, detail, last, previous } = useCombatReports({ s, side, locate })
  const pressed = useRef<{ button: HTMLButtonElement; token: object } | null>(null)
  const [expanded, setExpanded] = useState(false)
  const recent = expanded ? rounds : rounds.slice(0, 3)
  if (!expanded && previous && !recent.includes(previous)) recent.push(previous)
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
      {selectedUnit?.id && selectedUnit.side === side && !s.winner && (
        <UnitHistory key={selectedUnit.id} s={s} unit={selectedUnit} locate={locate} />
      )}
      {(rounds.length > 0 || last) && (
        <div className="combat-history">
          <b>近期实算</b>
          {last && !previous && expiredNotice(last, s)}
          {recent.map((round) => (
            <button key={round.key} type="button" aria-haspopup="dialog"
              onClick={() => open(round.at, round)}>
              <span>{reportTime(s, round.minute)}</span>
              <strong>{place(s, round.at)}</strong>
              <small>{round === previous && '上次查看 · '}{round.reports.length} 条</small>
            </button>
          ))}
          {(expanded ? rounds.length > 3 : rounds.length > recent.length) && <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? '收起战报' : '查看其余 ' + (rounds.length - recent.length) + ' 轮'}
          </button>}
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
                  onPointerDown={e => {
                    if (e.button === 0) pressed.current = { button: e.currentTarget, token: focusToken }
                  }}
                  onPointerCancel={() => { pressed.current = null }}
                  onBlur={e => { if (pressed.current?.button === e.currentTarget) pressed.current = null }}
                  onKeyDown={e => {
                    if (e.key !== ' ' && e.key !== 'Enter') return
                    e.stopPropagation()
                    if (e.repeat) e.preventDefault()
                    else pressed.current = { button: e.currentTarget, token: focusToken }
                  }}
                  onClick={e => {
                    const start = pressed.current
                    pressed.current = null
                    // 鼠标和触摸必须在本按钮上按下。保留辅助技术触发的直接点击。
                    if (e.detail > 1 || (e.detail && !start)) return
                    if (start && (start.button !== e.currentTarget || start.token !== focusToken)) return staleFocus()
                    concentrate(u.at)
                  }}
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
        const balance = balances.get(at)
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
                <span data-tone={balance?.tone}>{balance?.label ?? '交战详情'}</span>
              </button>
              <button type="button" aria-label={'定位 ' + place(s, at)} onClick={() => locate(at)}>
                <LocateFixed size={16} />
              </button>
            </div>
            <details className="fire-breakdown">
              <summary>我方 {balance?.count ?? group.length} 支 · 查看火力与部署</summary>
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
            </details>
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
        <details className="fire-breakdown">
          <summary>火力如何影响战损？</summary>
          <p className="fire-legend">
            百分比为本轮战术火力修正。战损还取决于兵力、士气、补给、经验、将领和掩体。炮兵不占正面。步兵减员后可散开躲避部分集火，仍承受全部组织冲击。
          </p>
        </details>
      )}
    </div>
  )
}
