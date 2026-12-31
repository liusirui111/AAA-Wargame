import { musterOccupants } from './map/musterOccupants'
import { createPortal } from 'react-dom'
import { recruitEstimates } from './map/recruitEstimate'
import { useEffect, useRef, useState } from 'react'
import { Building2, ChevronRight, Flag, Medal, Package, Search, Shield, Swords, X } from 'lucide-react'
import { clock, coords, day, grounds, Modal } from './common'
import type { Army, Cell, Kind, Side, State, Unit } from './types'
import type { Receipt } from './session'
import { armyName } from './formation'
import { cityName, factionFor, opposing, pointsFor } from './victory'
import { objectiveDefense } from './map/objectiveDefense'
import { trainingQueue } from './map/trainingQueue'
import { RallyActions, type RallyControl } from './Rally'
import './staff.css'
import './ready-town.css'

const specialties = [
  { icon: Swords, bonus: '攻击 +15%' },
  { icon: Shield, bonus: '所受伤害 −15%' },
  { icon: Package, bonus: '每轮开火少消耗 2 补给' },
]

export const officers = {
  blue: [
    { name: '莱昂·瓦勒纳', bio: '由步兵连长升任，习惯把预备队留到交战最紧的一刻。' },
    { name: '伊蕾娜·莫尔塞', bio: '曾负责河镇守备，擅长组织轮换，让守军稳住阵地。' },
    { name: '埃米尔·德桑瓦', bio: '铁路调度官出身，能够用有限的车队维持前线补给。' },
  ],
  red: [
    { name: '奥斯卡·芬岑', bio: '早年领过骑兵队，善于让分散的部队在同一时刻投入战斗。' },
    { name: '格蕾塔·施泰伦', bio: '曾任工兵教官，专长是阵地布置与守军轮换。' },
    { name: '马提亚斯·霍尔文', bio: '由军需部门调任，熟悉各路车队的载量和周转时间。' },
  ],
} satisfies Record<Side, { name: string; bio: string }[]>

const easternOfficers: typeof officers = {
  blue: [
    { name: '米哈伊尔·韦利科夫', bio: '曾在维尔纳带领步兵，喜欢让先遣队摸清林间通路，再把预备队投入缺口。' },
    { name: '安德烈·德罗宁', bio: '在科夫诺负责要塞守备，熟悉河岸阵地和轮换，能为退下来的部队争取整顿时间。' },
    { name: '谢尔盖·维利亚申', bio: '华沙军区铁路军需官出身，按车站的卸载能力分配列车和马车。' },
  ],
  red: [
    { name: '康拉德·冯·埃伦费尔', bio: '由东普鲁士步兵团调任，擅长让各纵队按约定时刻会合，在局部集中火力。' },
    { name: '马特亚什·科瓦罗茨', bio: '曾在加利西亚指挥工兵，熟悉河谷与木桥，常把后备阵地布置在山脊背面。' },
    { name: '弗朗茨·施托尔纳', bio: '克拉科夫军需处出身，擅长在铁路终点调集车队，为离开干线的部队持续送补给。' },
  ],
}

export function officersFor(state: Pick<State, 'theater'>) {
  return state.theater === 'east' ? easternOfficers : officers
}

function OfficerAppointment({
  command,
  state,
  appoint,
}: {
  command: Army | Unit
  state: State
  appoint: (n: number) => void
}) {
  const [open, setOpen] = useState(false)
  const isArmy = 'members' in command
  const general = command.general ?? 0
  const roster = officersFor(state)[command.side]
  const current = roster[general - 1]
  const name = isArmy ? armyName(command.id) : command.name
  const title = isArmy ? '任命集团军将领' : '任命将领'
  const blocked = state.winner ? '战局已结束' : !isArmy && command.fighting ? '所选部队正在交战' : ''
  const armies = (state.armies ?? []).filter((army) => army.side === command.side)
  const members = new Set(armies.flatMap((army) => army.members))
  const close = () => setOpen(false)
  const choose = (n: number) => {
    appoint(n)
    close()
  }

  return (
    <>
      <button
        type="button"
        className={isArmy ? 'staff-appoint staff-army-appoint' : 'staff-appoint'}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={(isArmy ? name + ' · ' : '') + title + (current ? '，现任' + current.name : '')}
        onClick={() => setOpen(true)}
      >
        {isArmy && <Flag size={14} aria-hidden="true" />}
        <span>{current?.name ?? (isArmy ? '未任命将领' : '任命将领')}</span>
        <ChevronRight size={13} aria-hidden="true" />
      </button>
      {open && (
        <Modal title={title} close={close}>
          <div className="staff-dossier">
            <p className="staff-context">
              <strong>{name}</strong>
              <span>
                {blocked ||
                  (isArmy ? '加成由全军共享，转任会解除将领原职。' : '将领可在独立部队和集团军之间转任。')}
              </span>
            </p>
            <ul className="staff-roster">
              {roster.map((officer, index) => {
                const number = index + 1
                const { icon: Icon, bonus } = specialties[index]
                const army = armies.find((a) => a.general === number)
                const unit = state.units.find(
                  (u) => u.side === command.side && u.general === number && !members.has(u.id),
                )
                const holder = army ? armyName(army.id) : unit?.name
                const selected = general === number
                const armyFighting =
                  !isArmy &&
                  army &&
                  state.units.some((u) => u.side === command.side && u.fighting && army.members.includes(u.id))
                const transferBlocked = armyFighting
                  ? '现任集团军有部队正在交战'
                  : unit?.fighting
                    ? '现任部队正在交战'
                    : ''
                const locked = blocked || transferBlocked
                return (
                  <li key={officer.name} className="staff-officer" data-current={selected}>
                    <span className="staff-badge">
                      <Icon size={19} aria-hidden="true" />
                    </span>
                    <div className="staff-details">
                      <h3>{officer.name}</h3>
                      <strong>{bonus}</strong>
                      <p>{officer.bio}</p>
                      {holder && !selected && (
                        <small>
                          现任 · {holder}
                          {transferBlocked ? ' · 交战中' : ''}
                        </small>
                      )}
                    </div>
                    {selected ? (
                      <span className="staff-current">现任</span>
                    ) : (
                      <button
                        className="staff-action"
                        type="button"
                        disabled={!!locked}
                        title={locked || undefined}
                        aria-label={(holder ? '转任' : '任命') + officer.name}
                        onClick={() => choose(number)}
                      >
                        {holder ? '转任' : '任命'}
                      </button>
                    )}
                  </li>
                )
              })}
            </ul>
            {current && (
              <button className="staff-dismiss" type="button" disabled={!!blocked} onClick={() => choose(0)}>
                解除 {current.name} 的任命
              </button>
            )}
          </div>
        </Modal>
      )}
    </>
  )
}

export function ArmyOfficer({
  army,
  state,
  appoint,
}: {
  army: Army
  state: State
  appoint: (n: number) => void
}) {
  return <OfficerAppointment key={army.side + ':' + army.id} command={army} state={state} appoint={appoint} />
}

export function OfficerBar({
  unit,
  state,
  appoint,
}: {
  unit: Unit
  state: State
  appoint: (n: number) => void
}) {
  const xp = unit.xp ?? 0
  const level = Math.floor(xp / 25)
  const army = state.armies?.find((a) => a.side === unit.side && a.members.includes(unit.id))
  const commander = army && officersFor(state)[unit.side][army.general - 1]

  return (
    <div className="staff-bar">
      <span className="staff-level" title={'经验 ' + xp + ' / 100 · 攻击 +' + level * 5 + '%'}>
        <Medal size={13} aria-hidden="true" />
        {level} 级
      </span>
      <span className="staff-meter">
        <meter min={0} max={100} value={xp} aria-label="部队经验" />
        <span>{xp}/100</span>
      </span>
      {army ? (
        <span className="staff-appoint staff-inherited" title={'由' + armyName(army.id) + '任命将领'}>
          <Flag size={12} aria-hidden="true" />
          <span>{commander?.name ?? '由集团军任命'}</span>
        </span>
      ) : (
        <OfficerAppointment key={unit.side + ':' + unit.id} command={unit} state={state} appoint={appoint} />
      )}
    </div>
  )
}

const branches = [
  { kind: 'infantry', label: '步兵', level: 1, minutes: 45, action: 'recruit' },
  { kind: 'cavalry', label: '骑兵', level: 2, minutes: 60, action: 'recruit-cavalry' },
  { kind: 'artillery', label: '炮兵', level: 3, minutes: 90, action: 'recruit-artillery' },
] as const

function townLevel(cell: Cell) {
  return cell.townLevel ?? (cell.hq || (cell.vp ?? 0) >= 4 ? 3 : cell.vp === 3 ? 2 : 1)
}
const cooldownMinutes = 180
const trainingLimit = 2
const armyLimit = 32
const townFilters = {
  all: '全部', headquarters: '战略中枢', recruitable: '可征兵', enemy: '敌控', empty: '己方空防', adjacent: '邻敌',
}
type TownFilter = keyof typeof townFilters

function musterStatus(state: State, side: Side) {
  const musters = (state.musters ?? []).filter((m) => m.side === side)
  const queue = trainingQueue(state, side)
  const trainingCount = queue.length
  const unitCount = state.units.filter((unit) => unit.side === side).length
  const recruitBlocked =
    state.winner || unitCount === 0
      ? '战局已结束'
      : trainingCount >= trainingLimit
        ? '训练名额已满'
        : unitCount + trainingCount >= armyLimit
          ? '部队名额已满'
          : ''
  function status(at: number, ownTown: boolean) {
    const record = ownTown ? musters.find((m) => m.at === at) : undefined
    const training = !!record && record.until > 0
    const remaining = training ? Math.max(0, record.until - state.minute) : 0
    const cooling = record ? Math.max(0, record.readyAt - state.minute) : 0
    // 训练和部队名额由阵营共享，征兵和集结命令只归城镇所属国。
    const allied = ownTown && !!state.commandNation && state.cells[at].nation !== state.commandNation
    const canRecruit = ownTown && !allied && !training && !cooling && !recruitBlocked
    return { training, remaining, cooling, canRecruit, recruitBlocked, record, allied,
      theater: state.theater, ended: !!state.winner,
      level: townLevel(state.cells[at]), kind: record?.kind ?? 'infantry' }
  }
  return { queue, trainingCount, unitCount, status, recruitBlocked }
}

type RecruitmentProps = {
  at: number
  rally: RallyControl
  recruit: (at: number, kind?: Kind) => void
  receipt?: Receipt | null
}

function sentBranch(receipt: Receipt | null | undefined, at: number) {
  const order = receipt?.order
  return order?.type === 'tactic' && order.unitId === 'town' && order.target === at
    ? branches.find(b => b.action === order.action) : undefined
}

function MusterAction({ at, name, info, recruit, receipt, rally }: RecruitmentProps & {
  name: string
  info: ReturnType<ReturnType<typeof musterStatus>['status']>
}) {
  const { training, remaining, cooling, canRecruit, recruitBlocked, level, kind } = info
  const batch = training && !info.ended ? info.record : undefined
  const current = branches.find(b => b.kind === kind)!
  const sent = info.allied ? undefined : sentBranch(receipt, at)
  const reply = sent ? receipt : null
  const pending = reply?.status === 'awaiting'
  return (
    <>
      <div className="staff-muster">
        <div className="staff-enlist-head">
          <b>{level} 级城镇</b>
          <span>{info.allied ? '盟国城镇 · 仅查看' : cooling ? '征兵冷却 · 余 ' + cooling + ' 分钟'
            : training ? '冷却结束 · 仍占名额' : recruitBlocked || '开训起冷却 ' + cooldownMinutes + ' 分钟'}</span>
        </div>
        {training ? (
          <div className="staff-training">
            <span>{current.label}{remaining ? '训练中 · 共 ' + current.minutes + ' 分钟' : '训练完成 · 等待部署'}</span>
            {remaining > 0 && <span>余 {remaining} 分钟</span>}
            <progress
              aria-label={name + current.label + '训练进度'}
              max={current.minutes}
              value={Math.max(0, current.minutes - remaining)}
            />
            {batch && remaining > 0 && <span>预计完训 {day(batch.until, info.theater)} {clock(batch.until)}</span>}
            {batch && <span>{batch.rallyAt === undefined
              ? '未设集结点，部署后原地待命。'
              : '部署后尝试前往集结点。发现被占或无路时原地待命。'}</span>}
            {!info.allied && info.record && <RallyActions batch={info.record} rally={rally} />}
          </div>
        ) : info.allied ? null : (
          <div className="staff-branches">
            {branches.map(b => {
              const locked = level < b.level
              const reason = locked ? '需 ' + b.level + ' 级城镇' : cooling ? '城镇冷却中' : recruitBlocked
              return (
                <button key={b.kind} type="button" className="staff-action"
                  disabled={locked || !canRecruit || pending}
                  aria-label={'在' + name + (b.kind === 'infantry' ? '征兵' : '招募' + b.label)}
                  title={b.label + '训练 ' + b.minutes + ' 分钟 · ' + (reason || '兵力 70，士气 75，补给 80')}
                  onClick={() => recruit(at, b.kind)}>
                  {pending && sent === b ? '发送中' : b.label}
                  <small>{locked ? '需 ' + b.level + ' 级' : b.minutes + ' 分钟'}</small>
                </button>
              )
            })}
          </div>
        )}
      </div>
      {reply && <small className="staff-receipt" role="status" data-rejected={reply.status === 'rejected'}>
        {sent?.label} · {reply.status === 'accepted' ? '征兵已确认' : reply.message}
      </small>}
    </>
  )
}

export function TownRecruitment({ state, side, at, close, ...action }: RecruitmentProps & {
  state: State
  side: Side
  close: () => void
}) {
  const name = cityName(state.cells[at], at)
  const { status } = musterStatus(state, side)
  const cell = state.cells[at]
  if (!cell.objective || cell.terrain !== 'town' || cell.owner !== side) return null
  const info = status(at, true)
  return (
    <section className="staff-city-order" aria-label={name + (info.allied ? '盟国城镇信息' : '征兵操作')}>
      <Building2 size={16} />
      <strong title={name}>{name}</strong>
      <MusterAction at={at} name={name} info={info} {...action} />
      <button type="button" aria-label="关闭城市征兵" onClick={close}><X size={16} /></button>
    </section>
  )
}

export function TownList({
  state,
  side,
  focus,
  recruit,
  rally,
  receipt,
}: {
  state: State
  side: Side
  focus: (at: number) => void
  rally: RallyControl
  recruit: (at: number, kind?: Kind) => void
  receipt?: Receipt | null
}) {
  const [query, setQuery] = useState('')
  const [chosen, setFilter] = useState<TownFilter>('all')
  const [patrolAt, setPatrolAt] = useState<number | null>(null)
  const [queueOpen, setQueueOpen] = useState(false)
  const filter = state.winner && chosen === 'adjacent' ? 'all' : chosen
  const defenseAt = objectiveDefense(state, side)
  const factions = factionFor(state)
  const weighted = (state.victoryTarget ?? 0) > 0
  const searchable = weighted || state.width >= 40 || state.height >= 30
  const { queue, trainingCount, unitCount, status, recruitBlocked } = musterStatus(state, side)
  // 沿用队列的待部署优先顺序，展开后由列表展示各城详情。
  const nextBatch = !queueOpen && !state.winner ? queue.find(m => !status(m.at, true).allied) : undefined
  const nextTown = nextBatch && cityName(state.cells[nextBatch.at], nextBatch.at)
  const objectives = state.cells.flatMap((cell, at) => {
    if (!cell.objective) return []
    const ownTown = cell.terrain === 'town' && cell.owner === side
    const { training, canRecruit } = status(at, ownTown)
    const rank = canRecruit ? 0 : training ? 1 : ownTown ? 2 : 3
    return [{ at, cell, name: cityName(cell, at), ownTown, canRecruit, rank, defense: defenseAt(at) }]
  })
  objectives.sort((a, b) =>
    (filter === 'empty' ? Number(!!b.defense?.homeHQ) - Number(!!a.defense?.homeHQ) : 0) ||
    a.rank - b.rank || (weighted
    ? Number(!!b.cell.hq) - Number(!!a.cell.hq) || pointsFor(b.cell) - pointsFor(a.cell)
    : 0))
  const needle = query.trim().normalize('NFKC').toLowerCase()
  const shown = queueOpen ? queue.map(m => objectives.find(o => o.at === m.at)!) : objectives.filter((objective) => {
    if (!objective.name.normalize('NFKC').toLowerCase().includes(needle)) return false
    if (filter === 'headquarters') return !!objective.cell.hq
    if (filter === 'recruitable') return objective.canRecruit
    if (filter === 'enemy') return objective.cell.owner === opposing(side)
    if (filter === 'empty') return objective.defense?.empty
    if (filter === 'adjacent') return !!objective.defense?.adjacent
    return true
  })

  // 轮巡跟随据点格号，排序变化只更新序号。离开结果集时清空记录，不自动移动镜头。
  const ready = !queueOpen && filter === 'recruitable'
  const patrol = ready || (!queueOpen && filter === 'adjacent')
  // 等回执的城市仍展示发送状态，但不作为可操作的轮巡目标。
  const route = ready && receipt?.status === 'awaiting' ? shown.filter(o => !sentBranch(receipt, o.at)) : shown
  const index = patrol ? route.findIndex(o => o.at === patrolAt) : -1
  useEffect(() => {
    if (index < 0 && patrolAt !== null) setPatrolAt(null)
  }, [index, patrolAt])
  function locate(at: number) {
    if (patrol) setPatrolAt(at)
    focus(at)
  }
  const previous = route[index <= 0 ? route.length - 1 : index - 1]
  const next = route[index + 1] ?? route[0]
  // 将当前城镇原有征兵卡提到首位，轮巡顺序仍按筛选结果，不重复创建征兵按钮。
  const current = ready ? route[index] : undefined
  const cards = current ? [current, ...shown.filter(o => o !== current)] : shown
  return (
    <div className="staff-towns">
      <div className="staff-town-controls">
          {searchable && !queueOpen && <label className="staff-town-search">
            <Search size={14} aria-hidden="true" />
            <input type="search" aria-label="查找城市或据点" placeholder="查找城市或据点"
              value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>}
          <div className="staff-town-filters" role="group" aria-label="据点筛选">
            {(Object.keys(townFilters) as TownFilter[]).map((key) => state.winner && key === 'adjacent' ? null : (
              <button key={key} type="button" aria-pressed={!queueOpen && filter === key}
                onClick={() => { if (filter !== key) setPatrolAt(null); setQueueOpen(false); setFilter(key) }}>
                {townFilters[key]}
              </button>
            ))}
          </div>
          {patrol && route.length > 0 ? (
            <div className="staff-patrol" role="group" aria-label={ready ? '可征兵城镇轮巡' : '邻敌据点轮巡'}
              onKeyDown={e => { if (e.code === 'Space' || e.key === 'Enter') e.stopPropagation() }}>
              {route.length > 1 && <button type="button" title={'定位' + previous.name}
                onClick={() => locate(previous.at)}>上一处</button>}
              {ready ? <span className="staff-ready-count" role="status">
                {current ? <><b title={current.name}>{current.name}</b>{index + 1} / {route.length}</> : '可征兵 ' + route.length + ' 城'}
              </span> : <span role="status">轮巡 {index + 1} / {route.length}</span>}
              <button type="button" title={'定位' + next.name}
                onClick={() => locate(next.at)}>{route.length === 1 ? (ready ? '定位城镇' : '定位据点') : '下一处'}</button>
            </div>
          ) : <small className="staff-town-count" role="status">{queueOpen
            ? '待部署优先 · 再点训练队列返回'
            : ready && shown.length ? '等待征兵回执'
            : shown.length + ' / ' + objectives.length + ' 个据点'}</small>}
      </div>
      {(queueOpen || objectives.some(o => o.cell.terrain === 'town')) && (
        <div className="staff-muster-summary">
          <button className="staff-queue-toggle" type="button" aria-pressed={queueOpen}
            onClick={() => setQueueOpen(open => !open)}>
            {state.commandNation ? '阵营训练队列' : '训练队列'} <b>{trainingCount}/{trainingLimit}</b>
          </button>
          {nextBatch && (
            <span className="staff-next-batch" title={nextTown}>
              <span>{nextTown}</span>
              {nextBatch.until <= state.minute ? '待部署' : '余' + (nextBatch.until - state.minute) + '分'}
            </span>
          )}
          <span>
            部队{' '}
            <b>
              {unitCount}/{armyLimit}
            </b>
          </span>
        </div>
      )}
      {shown.length ? (
        <ul className="staff-objectives">
          {cards.map(({ at, cell, name, ownTown, defense }) => {
            const occupants = queueOpen ? musterOccupants(state, side, at) : []
            const Icon = cell.terrain === 'town' ? Building2 : Flag
            return (
              <li key={at} className="staff-objective" data-own-town={ownTown}>
                <button
                  type="button"
                  className="staff-locate"
                  aria-label={'定位' + name}
                  title={'定位' + name}
                  aria-current={index >= 0 && patrolAt === at ? true : undefined}
                  onClick={() => locate(at)}
                >
                  <span className="staff-town-sign">
                    <Icon size={17} aria-hidden="true" />
                  </span>
                  <span className="staff-town-name">
                    <strong>{name}</strong>
                    <small>
                      {cell.terrain === 'town' && !ownTown && townLevel(cell) + ' 级'}{grounds[cell.terrain]} · {coords(at, state.width)}
                    </small>
                    {weighted && (
                      <span className="staff-town-values">
                        <span className="staff-victory-points">{pointsFor(cell)} 分</span>
                        {cell.hq && <span className="staff-hq">{factions[cell.hq]}战略中枢</span>}
                      </span>
                    )}
                  </span>
                  <span className="staff-owner" data-side={cell.owner || 'neutral'}>
                    {weighted && <small>控制方</small>}
                    {cell.owner ? factions[cell.owner] : '中立'}
                  </span>
                  <ChevronRight size={14} aria-hidden="true" />
                  {defense && (
                    <span className="staff-defense" data-empty={defense.empty}>
                      <span>{defense.empty ? '空防' : '有驻军'}</span>
                      {defense.routed && <span>溃退中</span>}
                      {defense.adjacent > 0 && <b>邻敌 {defense.adjacent}</b>}
                    </span>
                  )}
                </button>
                {ownTown && (
                  <MusterAction at={at} name={name} info={status(at, ownTown)} recruit={recruit} receipt={receipt} rally={rally} />
                )}
                {occupants.length > 0 && (
                  <details className="staff-occupants" key={status(at, ownTown).record?.until}
                    onKeyDown={e => { if (e.code === 'Space') e.stopPropagation() }}>
                    <summary>查看占位友军 · {occupants.length}</summary>
                    <p>仅定位城内和周边部署格的友军。腾空后仍需满足部署条件。</p>
                    {occupants.map(u => (
                      <button type="button" key={u.id} onClick={() => focus(u.at)}>
                        <span>{u.name}</span><small>{u.at === at ? '城内' : '邻格'} · {coords(u.at, state.width)}</small>
                      </button>
                    ))}
                  </details>
                )}
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="staff-empty">
          {queueOpen ? '当前没有训练中或等待部署的部队' : !objectives.length ? '本地图没有据点' : filter === 'recruitable' && !needle
            ? recruitBlocked || (state.commandNation ? '本国暂无可立即征兵的城镇' : '当前没有可立即征兵的城镇') : filter === 'adjacent' && !needle
              ? '己方据点邻格暂无目视敌军' : '没有符合条件的据点'}
        </p>
      )}
    </div>
  )
}

// 打开时固定目标格，选中部队继续移动时不改变本次比较的目的地。
export function RecruitCheck({ state, side, at }: { state: State; side: Side; at: number }) {
  const [target, setTarget] = useState<number | null>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  function close() {
    setTarget(null)
    requestAnimationFrame(() => {
      if (document.activeElement === document.body && !document.querySelector('dialog[open]')) {
        trigger.current?.focus({ preventScroll: true })
      }
    })
  }
  return <>
    <button ref={trigger} type="button" className="recruit-check" aria-haspopup="dialog"
      onKeyDown={e => { if (e.code === 'Space') e.stopPropagation() }}
      title="以本部当前所在格为目标，比较各城新兵增援耗时" onClick={() => setTarget(at)}>增援试算</button>
    {target !== null && createPortal(
      <Modal title="增援试算" close={close}>
        <RecruitTimes state={state} side={side} target={target} />
      </Modal>, document.body)}
  </>
}

function RecruitTimes({ state, side, target }: { state: State; side: Side; target: number }) {
  const { status } = musterStatus(state, side)
  const plan = recruitEstimates(state, side, target, branches, status)
  const reasons = {
    'invalid-target': '目标格无效',
    'water-target': '水域不能作为增援目标',
    'no-recruits': status(target, false).recruitBlocked || (state.commandNation ? '本国暂无可立即征兵的城镇' : '暂无可立即征兵的己方城镇'),
    unreachable: '可征城镇均无陆路通达目标格',
  }
  return (
    <section className="recruit-times">
      <strong>目标格 · {state.cells[target]?.name} {coords(target, state.width)}</strong>
      <p>按现在开训、在城内完成部署估算。仅比较地形行军，不含部署等待、拥堵和交战。不会征兵或修改集结点。</p>
      {plan.reason ? <p role="status">{reasons[plan.reason]}</p> :
        <div tabIndex={0} role="region" aria-label="增援用时排名">
          <table>
            <thead><tr><th>可征城市</th><th>兵种</th><th>训练</th><th>行军</th><th>总分钟</th></tr></thead>
            <tbody>{plan.estimates.map(row =>
              <tr key={row.at + row.kind}>
                <th scope="row">{cityName(state.cells[row.at], row.at)}<small>{coords(row.at, state.width)}</small></th>
                <td>{branches.find(b => b.kind === row.kind)!.label}</td>
                <td>{row.training}</td><td>{row.march}</td><td>{row.total}</td>
              </tr>)}</tbody>
          </table>
        </div>}
      {!!plan.unreachable.length && <p>无陆路 · {plan.unreachable.map(i => cityName(state.cells[i], i)).join('、')}</p>}
    </section>
  )
}
