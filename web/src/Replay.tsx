import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, BookOpen, Castle, Crosshair, Flag, Minus, Pause, Play, Plus, ScanLine, SkipBack, SkipForward } from 'lucide-react'
import { clock, coords, day, grounds } from './common'
import MapView from './map/MapView'
import { ReportFilter, type ReportCategory } from './ReportFilter'
import { ReportStamp, ReportCalculation } from './ReportStamp'
import { recentReports, REPORT_LIMIT } from './map/reportFilter'
import { leadChanges } from './map/replayLead'
import { kindLossInterval } from './map/replayKindLoss'
import { lossInterval, peakLossIndex } from './map/replayLoss'
import { firstDistress } from './map/replayDistress'
import type { Army, Cell, MapProps, Room, Side, State, Unit } from './types'
import { cityName, factionFor, pointsFor, resolveSettlement, situation } from './victory'
import './replay.css'

type Report = NonNullable<State['events']>[number]
type Snapshot = Omit<State, 'events'>
type HeadquartersChange = { at: number; minute: number; owner: Cell['owner'] }

export interface Frame {
  state: Snapshot
  events: Report[]
  armyChanged?: boolean
  gapBefore?: boolean
  headquarters?: HeadquartersChange[]
}

const FRAME_LIMIT = 180
const SAMPLE_MINUTES = 5
const FRAME_REPORT_LIMIT = 128
const ROUTE_BYTES_LIMIT = 12 * 1024 * 1024
const SIDES: Side[] = ['blue', 'red']
// 每个据点用同一个字节记录阵营和指挥国，换国不换阵营时也要留帧。
const NATIONS = [undefined, 'germany', 'austria', 'russia']
const ownership = (cell: Cell) => OWNERS.indexOf(cell.owner) + 4 * Math.max(0, NATIONS.indexOf(cell.nation))
const OWNERS: Cell['owner'][] = [undefined, '', 'blue', 'red']

type RecordedFrame = Frame & { routeBuffers: ArrayBufferLike[] }

function reuseBytes<T extends Uint8Array | undefined>(next: T, previous: T): T {
  return next && previous?.length === next.length && next.every((byte, at) => byte === previous[at]) ? previous : next
}

function packVisibility(visible: State['visible']) {
  if (!visible) return undefined
  const bits = new Uint8Array(Math.ceil(visible.length / 8))
  visible.forEach((seen, at) => {
    if (seen) bits[at >>> 3] |= 1 << (at & 7)
  })
  return bits
}

function packRoute(path: number[], previous?: Uint16Array): Uint16Array {
  const skip = (previous?.length ?? 0) - path.length
  if (previous && skip === 0 && path.every((at, index) => at === previous[index])) return previous
  if (previous && skip > 0 && path.every((at, index) => at === previous[skip + index])) return previous.subarray(skip)
  return Uint16Array.from(path)
}

function sameList<T>(next: readonly T[] = [], previous: readonly T[] = []) {
  return next.length === previous.length && next.every((value, index) => value === previous[index])
}

function shareList<T>(next: T[] | undefined, previous: T[] | undefined): T[] | undefined {
  return sameList(next, previous) ? previous : next
}

function shareQueue(next: Army['queue'], previous: Army['queue']): Army['queue'] {
  if (!next?.length) return undefined
  const queue = next.map((stage, index) => {
    const last = previous?.[index]
    return last?.mode === stage.mode && sameList(last.line, stage.line) ? last : stage
  })
  return shareList(queue, previous)
}

function archiveArmies(state: State, side: Side, previous: Army[] = []) {
  const own = (state.armies ?? []).filter((army) => army.side === side).sort((a, b) => a.id - b.id)
  let changed = own.length !== previous.length
  const armies = own.map((army) => {
    const last = previous.find((record) => record.id === army.id)
    if (!last) {
      changed = true
      return army
    }

    const members = sameList(army.members, last.members) ? last.members : army.members
    const front = shareList(army.front, last.front)
    const offensive = shareList(army.offensive, last.offensive)
    const manual = shareList(army.manual, last.manual)
    const queue = shareQueue(army.queue, last.queue)
    const nextTargets = Object.entries(army.targets ?? {})
    const sameTargets = nextTargets.length === Object.keys(last.targets ?? {}).length &&
      nextTargets.every(([unit, at]) => last.targets?.[unit] === at)
    const planChanged = army.general !== last.general || army.mode !== last.mode || army.paused !== last.paused ||
      army.doctrine !== last.doctrine || army.fireAt !== last.fireAt ||
      queue !== (last.queue?.length ? last.queue : undefined) ||
      members !== last.members || front !== last.front || offensive !== last.offensive || manual !== last.manual
    const progress = army.progress
    const oldProgress = last.progress
    const sameProgress = progress?.reason === oldProgress?.reason && progress?.ready === oldProgress?.ready &&
      progress?.need === oldProgress?.need && progress?.at === oldProgress?.at

    changed ||= planChanged
    if (!planChanged && sameTargets && sameProgress) return last
    return { ...army, members, front, offensive, manual, queue, targets: sameTargets ? last.targets : army.targets }
  })
  return { armies: armies.length ? (sameList(armies, previous) ? previous : armies) : undefined, changed }
}

function observedEnemy(unit: Unit, terminal: boolean): Unit {
  return {
    id: 'contact:' + unit.at, name: terminal ? unit.name : '', side: unit.side, kind: unit.kind, at: unit.at,
    hp: terminal ? unit.hp : Math.ceil(unit.hp / 25) * 25, morale: 0, supply: 0, path: null,
    progress: 0, fighting: terminal && unit.fighting,
  }
}

class ChronicleMap {
  private readonly objectives: number[]
  private readonly initialOwners: Uint8Array
  private owners: Uint8Array
  private visibility?: Uint8Array
  private routes = new Map<string, Uint16Array>()
  private cellView?: { owners: Uint8Array; cells: Cell[] }
  private visibilityView?: { bits: Uint8Array; cells: boolean[] }
  private routeView?: { frame: object; paths: Map<Uint16Array, number[]> }

  constructor(private readonly layout: Cell[]) {
    this.objectives = layout.flatMap((cell, at) => cell.objective ? [at] : [])
    this.initialOwners = this.readOwners(layout)
    this.owners = this.initialOwners
  }

  private readOwners(cells: Cell[]) {
    return Uint8Array.from(this.objectives, (at) => ownership(cells[at]))
  }

  objectivesChanged(cells: Cell[]) {
    return this.objectives.some((at, index) => ownership(cells[at]) !== this.owners[index])
  }

  headquartersChanges(state: State, reports: Report[]) {
    const names = factionFor(state)
    const changes: HeadquartersChange[] = []
    this.objectives.forEach((at, index) => {
      const cell = state.cells[at]
      if (!cell.hq) return
      let owner = OWNERS[this.owners[index] % 4]
      const captureName = cell.name || `第${at}号据点`
      for (const event of reports) {
        if (event.at !== at) continue
        const capturedBy = SIDES.find((side) => event.text === `${names[side]}占领了${captureName}。`)
        if (!capturedBy || capturedBy === owner) continue
        changes.push({ at, minute: event.minute, owner: capturedBy })
        owner = capturedBy
      }
      if (owner !== cell.owner) changes.push({ at, minute: state.minute, owner: cell.owner })
    })
    return changes.sort((a, b) => a.minute - b.minute)
  }

  private cellsAt(owners: Uint8Array) {
    if (owners === this.initialOwners) return this.layout
    if (this.cellView?.owners === owners) return this.cellView.cells
    const cells = this.layout.slice()
    this.objectives.forEach((at, index) => {
      const owner = OWNERS[owners[index] % 4]
      const nation = NATIONS[owners[index] >> 2]
      if (ownership(cells[at]) !== owners[index]) cells[at] = { ...cells[at], owner, ...(nation || cells[at].nation ? { nation } : {}) }
    })
    this.cellView = { owners, cells }
    return cells
  }

  private visibleAt(bits: Uint8Array | undefined) {
    if (!bits) return undefined
    if (this.visibilityView?.bits === bits) return this.visibilityView.cells
    const cells = Array.from({ length: this.layout.length }, (_, at) => !!(bits[at >>> 3] & (1 << (at & 7))))
    this.visibilityView = { bits, cells }
    return cells
  }

  private pathAt(frame: object, route: Uint16Array) {
    if (this.routeView?.frame !== frame) this.routeView = { frame, paths: new Map() }
    const { paths } = this.routeView
    let path = paths.get(route)
    if (!path) {
      path = Array.from(route)
      paths.set(route, path)
    }
    return path
  }

  capture(state: State, side: Side, events: Report[], armies: Army[] | undefined, armyChanged: boolean,
    headquarters: HeadquartersChange[]): RecordedFrame {
    const { name, width, height, contacts, holdSide, holdMinutes, minute, winner, theater, victoryTarget, settlement, surrendered } = state
    const archive = this
    const frame = {}
    const owners = this.owners = reuseBytes(this.readOwners(state.cells), this.owners)
    const bits = this.visibility = reuseBytes(packVisibility(state.visible), this.visibility)
    const routes = new Map<string, Uint16Array>()
    const compress = (key: string, path: number[]) => {
      const route = packRoute(path, this.routes.get(key))
      routes.set(key, route)
      return route
    }
    const units = state.units.flatMap((entry) => {
      if (entry.side !== side) {
        return winner || state.visible?.[entry.at] ? [observedEnemy(entry, !!winner)] : []
      }
      const { path, waypoints, ...unit } = entry
      const route = path && compress(unit.id, path)
      const queued = waypoints && compress(unit.id + ':waypoints', waypoints)
      return [{
        ...unit,
        get path() { return route && archive.pathAt(frame, route) },
        get waypoints() { return queued && archive.pathAt(frame, queued) },
      }]
    })
    this.routes = routes

    // 地形在对局中固定，每帧只保留据点归属与压缩视野。读到该帧时才展开地图与路线。
    // 即使终局公开双方，也只记录本方累计值。
    const loss = state.casualties?.[side]
    // 兵种战损按当帧可见范围独立保存，终局公开双方也不回填此前的快照。
    const kindLosses: State['kindLosses'] = {}
    for (const team of (winner ? ['blue', 'red'] as const : [side])) {
      const rows = state.kindLosses?.[team]
      if (rows?.length === 3) kindLosses[team] = [{ ...rows[0] }, { ...rows[1] }, { ...rows[2] }]
    }
    const snapshot = {
      ...(kindLosses.blue || kindLosses.red ? { kindLosses, kindLossesSince: state.kindLossesSince } : {}),
      ...(state.nationLosses ? { nationLosses: Object.fromEntries(Object.entries(state.nationLosses)
        .filter(([key]) => winner || (key === 'russia' ? side === 'blue' : side === 'red'))
        .map(([key, value]) => [key, { ...value }])) } : {}),
      casualties: loss && { [side]: { hp: loss.hp, units: loss.units } },
      casualtiesSince: state.casualtiesSince,
      name, width, height, units, armies, contacts, holdSide, holdMinutes, minute, winner,
      theater, victoryTarget, settlement, surrendered: winner ? surrendered : undefined,
      get cells() { return archive.cellsAt(owners) },
      get visible() { return archive.visibleAt(bits) },
    }
    return { state: snapshot, events, armyChanged, headquarters,
      routeBuffers: [...new Set([...routes.values()].map((route) => route.buffer))] }
  }
}

function removeCrowdedFrame(frames: RecordedFrame[]) {
  let best = -1
  let bestScore = Infinity
  const last = frames.at(-1)
  for (let at = 1; at < frames.length - 1; at++) {
    if (last?.state.winner && at === frames.length - 2 && frames[at].state.minute === last.state.minute) continue
    const span = frames[at + 1].state.minute - frames[at - 1].state.minute
    const score = (span + 1) * (frames[at].headquarters?.length ? 32 : frames[at].armyChanged ? 4 : frames[at].events.length ? 2 : 1)
    if (score < bestScore) {
      best = at
      bestScore = score
    }
  }
  if (best === -1) return undefined
  // 压缩时标明下一条记录缺了直接前帧，不改写已发布的历史对象。
  frames[best + 1] = { ...frames[best + 1], gapBefore: true }
  return frames.splice(best, 1)[0]
}

function limitFrames(frames: RecordedFrame[]) {
  if (frames.length > FRAME_LIMIT) removeCrowdedFrame(frames)
  const references = new Map<ArrayBufferLike, number>()
  let bytes = 0
  for (const frame of frames) {
    for (const buffer of frame.routeBuffers) {
      const count = references.get(buffer) ?? 0
      if (!count) bytes += buffer.byteLength
      references.set(buffer, count + 1)
    }
  }
  while (bytes > ROUTE_BYTES_LIMIT && frames.length > 2) {
    const removed = removeCrowdedFrame(frames)
    if (!removed) break
    for (const buffer of removed.routeBuffers) {
      const count = references.get(buffer)!
      if (count === 1) {
        references.delete(buffer)
        bytes -= buffer.byteLength
      } else references.set(buffer, count - 1)
    }
  }
  return frames
}

function reportKey(event: Report) {
  return JSON.stringify([event.text, event.at, event.from, event.category, event.unitId, event.calc])
}

function newReports(previous: State | undefined, current: State): Report[] {
  const reports = current.events ?? []
  if (!previous) return current.winner ? reports.filter((event) => event.minute === current.minute) :
    current.minute === 0 ? reports : []

  const seen = new Map<string, number>()
  for (const event of previous.events ?? []) {
    if (event.minute !== previous.minute) continue
    const key = reportKey(event)
    seen.set(key, (seen.get(key) ?? 0) + 1)
  }
  return reports.filter((event) => {
    if (event.minute !== previous.minute) return event.minute > previous.minute
    const key = reportKey(event)
    const count = seen.get(key) ?? 0
    if (count === 0) return true
    seen.set(key, count - 1)
    return false
  })
}

function recordFrame(frames: RecordedFrame[], map: ChronicleMap, previous: State | undefined, state: State, side: Side): RecordedFrame[] {
  const last = frames.at(-1)
  if (last?.state.winner) return frames

  const events = newReports(previous, state)
  const headquarters = last ? map.headquartersChanges(state, events) : []
  const { armies, changed } = archiveArmies(state, side, last?.state.armies)
  const armyChanged = !!last && changed
  const sameMinute = last?.state.minute === state.minute
  const periodic = !last || Math.floor(state.minute / SAMPLE_MINUTES) > Math.floor(last.state.minute / SAMPLE_MINUTES)
  const hadContact = previous?.units.some((unit) => unit.side === side && unit.fighting)
  const hasContact = state.units.some((unit) => unit.side === side && unit.fighting)
  const important = state.winner || armyChanged || events.length || headquarters.length || map.objectivesChanged(state.cells) ||
    hadContact !== hasContact || previous?.holdSide !== state.holdSide
  const replace = sameMinute && frames.length > 1 && !armyChanged && !state.winner
  if (!replace && !periodic && !important) return frames

  // 阵营快照为会话收到的独立对象，帧之间共用原始字段，不保留滚动战报的整份副本。
  const reports = (replace ? [...last.events, ...events] : events).slice(-FRAME_REPORT_LIMIT)
  const frame = map.capture(state, side, reports, armies, armyChanged || !!(replace && last.armyChanged),
    replace && last.headquarters?.length ? [...last.headquarters, ...headquarters] : headquarters)
  if (replace && last.gapBefore) frame.gapBefore = true
  return limitFrames([...(replace ? frames.slice(0, -1) : frames), frame])
}

export function useChronicle(room: Room, side: Side): Frame[] {
  const { code, state } = room
  const previous = useRef<{ code: string; side: Side; state: State; map: ChronicleMap; frames: RecordedFrame[] } | null>(null)
  const [archive, setArchive] = useState<{ code: string; side: Side; frames: Frame[] } | null>(null)

  useEffect(() => {
    const last = previous.current
    if (last?.code === code && last.side === side && last.state === state) return
    const sameEntry = last?.code === code && last.side === side && last.state.minute <= state.minute &&
      last.state.width === state.width && last.state.height === state.height && last.state.name === state.name &&
      last.state.theater === state.theater && last.state.victoryTarget === state.victoryTarget
    const map = sameEntry ? last.map : new ChronicleMap(state.cells)
    const next = recordFrame(sameEntry ? last.frames : [], map, sameEntry ? last.state : undefined, state, side)
    previous.current = { code, side, state, map, frames: next }
    if (next !== last?.frames) setArchive({ code, side, frames: next })
  }, [code, side, state])

  return archive?.code === code && archive.side === side ? archive.frames : []
}

function phases(frames: Frame[], side: Side) {
  const groups: { label: string; index: number }[] = []
  let contacted = false
  for (const [index, { state }] of frames.entries()) {
    contacted ||= state.units.some((unit) => unit.side === side && unit.fighting)
    const holding = state.holdSide && resolveSettlement(state).holdMinutes > 0
    const label = state.winner ? '终局' : holding ? '控制计时' : contacted ? '接敌与争夺' : '部署与调动'
    if (groups.at(-1)?.label !== label) groups.push({ label, index })
  }
  return groups
}

function Forces({ state, first, side }: { state: Snapshot; first: Snapshot; side: Side }) {
  const board = useMemo(() => situation(state), [state])
  const names = factionFor(state)
  const rules = resolveSettlement(state)
  const showPoints = !!state.victoryTarget || !!rules.scoreTarget
  const timeLeft = Math.max(0, rules.timeLimit - state.minute)
  return (
    <section className="replay-forces" aria-labelledby="replay-forces-title">
      <h2 id="replay-forces-title"><Flag size={15} /> 双方战况</h2>
      <div className="replay-forces-grid">
        {SIDES.map((army) => {
          const units = state.units.filter((unit) => unit.side === army)
          const objectives = board.cities.filter((cell) => cell.owner === army).length
          const strength = units.reduce((sum, unit) => sum + unit.hp, 0)
          const exact = army === side || !!state.winner
          const initial = first.units.reduce((sum, unit) => sum + (unit.side === army ? unit.hp : 0), 0)
          const change = strength - initial
          return (
            <article className={'replay-force ' + army} key={army}>
              <h3>{names[army]} {army === side && <small>我方</small>}</h3>
              <dl>
                {showPoints ? <div><dt>胜利点</dt><dd>{board.score[army]}{rules.scoreTarget > 0 && <small> / {rules.scoreTarget}</small>}</dd></div>
                  : <div><dt>据点</dt><dd>{objectives}<small> / {board.cities.length}</small></dd></div>}
                {board.bases[army].length > 0 && <div><dt>本方中枢失守</dt>
                  <dd>{board.falls[army]}<small> / {board.bases[army].length}</small></dd></div>}
                <div><dt>{exact ? '在场部队' : '目击敌军'}</dt><dd>{units.length}<small> 支</small></dd></div>
                {exact && <div><dt>总兵力</dt><dd>{strength}</dd></div>}
              </dl>
              {army === side && <p>较记录起点 {change > 0 ? '+' : ''}{change} 兵力</p>}
            </article>
          )
        })}
      </div>
      {showPoints && <p className="replay-hold">当前控制分 · 地图共 {board.total} 分</p>}
      {state.settlement?.scoreTarget === 0 && <p className="replay-hold">分数线已关闭</p>}
      <p className="replay-hold">
        {rules.timeLimit > 0
          ? <>{timeLeft > 0 ? `距时限 ${timeLeft} / ${rules.timeLimit} 战场分钟` : `已到 ${rules.timeLimit} 战场分钟时限`}
            {' · '}到时若仍未分胜负，按控制分结算，高分获胜，同分平局</>
          : '整局不限时'}
      </p>
      {rules.holdMinutes > 0 ? (
        <p className="replay-hold">
          {state.holdSide ? `${names[state.holdSide]}连续控制多数据点 ${state.holdMinutes} / ${rules.holdMinutes} 分钟`
            : `过半连续守时 ${rules.holdMinutes} 分钟`}
        </p>
      ) : state.settlement?.holdMinutes === 0 && !state.victoryTarget &&
        <p className="replay-hold">过半连续守时已关闭</p>}
    </section>
  )
}

function Headquarters({ frames, index, seekAt }: {
  frames: Frame[]
  index: number
  seekAt: (frame: number, at: number) => void
}) {
  const moments = useMemo(() => frames.flatMap((frame, frameIndex) =>
    (frame.headquarters ?? []).map((change) => ({ ...change, frameIndex }))), [frames])
  if (!moments.length) return null
  const state = frames[index].state
  const names = factionFor(state)
  return (
    <section className="replay-hq" aria-labelledby="replay-hq-title">
      <h2 id="replay-hq-title"><Castle size={15} /> 中枢易手</h2>
      <ol>
        {moments.map(({ at, minute, owner, frameIndex }, i) => (
          <li key={i}>
            <button type="button" aria-current={frameIndex === index ? 'step' : undefined}
              onClick={() => seekAt(frameIndex, at)}>
              <time>{day(minute, state.theater)} {clock(minute)}</time>
              <span>{cityName(state.cells[at], at)} · {owner ? `${names[owner]}控制` : '中立'}</span>
              <Crosshair size={14} aria-hidden="true" />
            </button>
          </li>
        ))}
      </ol>
    </section>
  )
}

const armyModes: Record<Army['mode'], string> = { idle: '待命', defend: '防守', attack: '进攻' }
const doctrineNames = { balanced: '均衡', assault: '强攻', careful: '稳进' }

function ArmyPlans({ state, side, frames, index, changes, seek, locate }: {
  state: Snapshot
  side: Side
  frames: Frame[]
  index: number
  changes: number[]
  seek: (index: number) => void
  locate: (at: number) => void
}) {
  const armies = state.armies?.filter((army) => army.side === side) ?? []
  if (!armies.length && !changes.length) return null

  const names = new Map(state.units.filter((unit) => unit.side === side).map((unit) => [unit.id, unit.name]))
  const before = changes.filter((at) => at < index).at(-1)
  const after = changes.find((at) => at > index)

  return (
    <section className="replay-armies" aria-labelledby="replay-armies-title">
      <h2 id="replay-armies-title"><Flag size={15} /> 己方集团军</h2>
      {changes.length > 0 && (
        <nav className="replay-army-navigation" aria-label="集团军变更记录">
          <button type="button" disabled={before === undefined} onClick={() => before !== undefined && seek(before)}>
            上次变更 {before !== undefined && clock(frames[before].state.minute)}
          </button>
          <button type="button" disabled={after === undefined} onClick={() => after !== undefined && seek(after)}>
            下次变更 {after !== undefined && clock(frames[after].state.minute)}
          </button>
        </nav>
      )}
      {armies.length ? (
        <div className="replay-army-list">
          {armies.map((army) => {
            const title = `第 ${army.id} 集团军`
            const lines = [
              { label: '防线', cells: army.front },
              { label: '进攻线', cells: army.offensive },
            ]
            return (
              <article key={army.id} className="replay-army">
                <header>
                  <h3>{title}</h3>
                  <span className="replay-army-phase" data-mode={army.mode} data-paused={army.paused}>
                    {army.paused ? `${armyModes[army.mode]} · 已暂停` : army.mode === 'idle' ? '待命' : `执行${armyModes[army.mode]}`}
                  </span>
                </header>
                <details>
                  <summary>{army.members.length} 支部队 · 战法 {doctrineNames[army.doctrine ?? 'balanced']}
                    {' · '}{army.general ? `将领编号 ${army.general}` : '未任命将领'}</summary>
                  <ul>
                    {army.members.map((unit) => (
                      <li key={unit}>{names.get(unit) ?? unit}{army.manual?.includes(unit) && <small>手动接管</small>}</li>
                    ))}
                  </ul>
                </details>
                <div className="replay-army-lines">
                  {lines.map(({ label, cells }) => cells?.length ? (
                    <button type="button" key={label} aria-label={`定位${title}${label}`}
                      onClick={() => locate(cells[Math.floor(cells.length / 2)])}>
                      <Crosshair size={14} aria-hidden="true" /> {label} · {cells.length === 1 ? '集结点' : `${cells.length} 格`}
                    </button>
                  ) : null)}
                </div>
                {!!army.queue?.length && (
                  <div className="replay-army-lines" aria-label={`${title}军令队列`}>
                    {army.queue.map(({ mode, line }, stage) => (
                      <button type="button" key={stage} onClick={() => locate(line[Math.floor(line.length / 2)])}>
                        <Crosshair size={14} aria-hidden="true" /> 后续 {stage + 1} · {mode === 'attack' ? '进攻线' : '防线'}
                      </button>
                    ))}
                  </div>
                )}
              </article>
            )
          })}
        </div>
      ) : <p className="replay-empty">本帧没有己方集团军</p>}
    </section>
  )
}

function ReplayArchive({ frames, side, close }: { frames: Frame[]; side: Side; close: () => void }) {
  const [index, setIndex] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [focus, setFocus] = useState<MapProps['focus']>(null)
  const [inspected, setInspected] = useState<number | null>(null)
  const first = frames[0].state
  const end = frames.length - 1
  const state = frames[index].state
  const previous = frames[index - 1]?.state
  const peak = useMemo(() => peakLossIndex(frames, side), [frames, side])
  const interval = lossInterval(previous, state, side)
  const gap = frames[index].gapBefore
  const byKind = kindLossInterval(previous, state, side, gap)
  const segments = useMemo(() => phases(frames, side), [frames, side])
  const armyChanges = useMemo(() => frames.flatMap((frame, at) => frame.armyChanged ? [at] : []), [frames])
  const phase = segments.filter((segment) => segment.index <= index).at(-1)
  const [category, setCategory] = useState<ReportCategory>('all')
  const reports = useMemo(() => recentReports(frames, index, category), [frames, index, category])
  const changes = useMemo(() => leadChanges(frames), [frames])
  const lastChange = changes.at(-1)
  // 反超前可能连续平分，播放起点取紧邻的留存帧，原领先方的最后一帧仍用于比分对照。
  const lastReplay = lastChange && { start: lastChange.index - 1, minute: lastChange.minute }
  const prior = changes.filter(c => c.index < index).at(-1)
  const next = changes.find(c => c.index > index)
  const current = changes.find(c => c.index === index)
  const distress = useMemo(() => firstDistress(frames, index, side), [frames, index, side])
  const final = !!state.winner
  const names = factionFor(state)
  const result = state.winner === 'draw' ? '平局' : state.winner
    ? state.surrendered ? `${names[state.surrendered]}主动投降，${names[state.winner]}获胜` : `${names[state.winner]}获胜`
    : ''
  const cell = inspected === null ? undefined : state.cells[inspected]
  const showPoints = !!state.victoryTarget || !!resolveSettlement(state).scoreTarget
  const timeLabel = `${day(state.minute, state.theater)} ${clock(state.minute)}`

  useEffect(() => {
    if (!playing || index >= end) return
    const timer = window.setTimeout(() => {
      setIndex(index + 1)
      if (index + 1 === end) setPlaying(false)
    }, 650)
    return () => window.clearTimeout(timer)
  }, [end, index, playing])

  const seek = (next: number) => {
    setPlaying(false)
    setIndex(next)
    setInspected(null)
  }
  const moveMap = (action: NonNullable<MapProps['focus']>['action'], at?: number) =>
    setFocus((old) => ({ action, at, seq: (old?.seq ?? 0) + 1 }))
  const seekAt = (frame: number, at: number) => {
    seek(frame)
    moveMap('center', at)
    setInspected(at)
  }

  return (
    <main className="replay-archive" aria-label="战役复盘" onKeyDown={(event) => {
      if (event.key === 'Escape') {
        // 避免同一次按键的浏览器默认行为再关闭刚恢复的结算弹窗。
        event.preventDefault()
        event.stopPropagation()
        close()
      }
    }}>
      <header className="replay-header">
        <button type="button" className="replay-back" onClick={close} autoFocus><ArrowLeft size={18} /> 返回战场</button>
        <div className="replay-title">
          <p><BookOpen size={14} /> 战役复盘</p>
          <h1>{state.name}</h1>
        </div>
        <p className="replay-span">
          <span>{first.minute ? '本次记录自' : '记录起点'} {day(first.minute, first.theater)} {clock(first.minute)}</span>
          <span>结算 {day(frames[end].state.minute, frames[end].state.theater)} {clock(frames[end].state.minute)}</span>
        </p>
      </header>

      <div className="replay-layout">
        <section className="replay-table" aria-label="战场地图和时间轴">
          <div className="replay-map-caption">
            <div className="replay-time"><time>{timeLabel}</time><span>{result || phase?.label}</span></div>
            <div className="replay-views" role="group" aria-label="地图视角">
              <button type="button" aria-pressed={!final} disabled={!end} onClick={() => seek(final ? end - 1 : index)}>{names[side]}视野</button>
              <button type="button" aria-pressed={final} onClick={() => seek(end)}>终局全图</button>
            </div>
          </div>
          <div className="replay-map">
            <MapView key={final ? 'final' : 'observed'} scenario={state} side={side} selectedId={null} grid editing={false} focus={focus}
              onCell={(at) => setInspected(at)} onHover={() => undefined} />
            <div className="replay-map-tools" role="group" aria-label="复盘地图工具">
              <button type="button" aria-label="放大地图" onClick={() => moveMap('in')}><Plus size={17} /></button>
              <button type="button" aria-label="缩小地图" onClick={() => moveMap('out')}><Minus size={17} /></button>
              <button type="button" aria-label="恢复全景" onClick={() => moveMap('reset')}><ScanLine size={17} /></button>
            </div>
            {cell && inspected !== null && <div className="replay-map-note">
              <strong>{cell.name || coords(inspected, state.width)}</strong>
              <small>{cell.sea ? '海面' : grounds[cell.terrain]}{cell.hq ? ` · ${names[cell.hq]}战略中枢` : cell.objective ? ' · 据点' : ''}
                {showPoints && cell.objective ? ` · ${pointsFor(cell)} 分` : ''}</small>
            </div>}
          </div>
          <div className="replay-timeline">
            <div className="replay-controls">
              <button type="button" aria-label="上一帧" disabled={index === 0} onClick={() => seek(index - 1)}><SkipBack size={17} /></button>
              <button type="button" className="replay-play" disabled={!end} onClick={() => {
                if (playing) setPlaying(false)
                else {
                  if (index === end) setIndex(0)
                  setInspected(null)
                  setPlaying(true)
                }
              }}>{playing ? <Pause size={15} /> : <Play size={15} />}{playing ? '暂停' : '播放'}</button>
              <button type="button" aria-label="下一帧" disabled={index === end} onClick={() => seek(index + 1)}><SkipForward size={17} /></button>
            </div>
            <div className="replay-scrub">
              <input type="range" min={0} max={end} step={1} value={index} disabled={!end}
                aria-label="复盘时间轴" aria-valuetext={`${timeLabel}，第 ${index + 1} 帧`}
                onChange={(event) => seek(event.currentTarget.valueAsNumber)} />
              <div><span>{clock(first.minute)}</span><span>{index + 1} / {frames.length} 帧</span><span>{clock(frames[end].state.minute)}</span></div>
            </div>
          </div>
          <nav className="replay-phases" aria-label="对局分段">
            {segments.map((segment) => <button type="button" key={segment.index} aria-current={segment === phase ? 'step' : undefined}
              onClick={() => seek(segment.index)}><time>{clock(frames[segment.index].state.minute)}</time>{segment.label}</button>)}
          </nav>
          <div className="replay-distress" role="group" aria-label="己方首次记录" aria-describedby="replay-distress-note">
            <p id="replay-distress-note">己方留存帧首次观测，实际发生时间可能更早。</p>
            {(['routed', 'cutOff'] as const).map((kind) => {
              const hit = distress[kind]
              const label = kind === 'routed' ? '首次溃退' : '首次断供'
              return (
                <button type="button" key={kind} disabled={!hit}
                  title={hit ? `定位${hit.name} · ${day(hit.minute, state.theater)} ${clock(hit.minute)} · ${coords(hit.at, state.width)}` : undefined}
                  onClick={() => hit && seekAt(hit.frameIndex, hit.at)}>
                  <strong>{label}</strong>
                  {hit && <time>{clock(hit.minute)}</time>}
                  <span>{hit ? hit.name : '暂无记录'}</span>
                  {hit && <Crosshair size={14} aria-hidden="true" />}
                </button>
              )
            })}
          </div>
        </section>

        <aside className="replay-dossier" aria-label="战况档案">
          <Forces state={state} first={first} side={side} />
          <section className="replay-loss" aria-label="我方区间战损">
            <strong>我方战损 · 相邻留存帧</strong>
            {peak !== null && <button type="button" onClick={() => seek(peak)}
              title="跳到我方每分钟平均损失最高的留存区间末帧">每分钟损失最高</button>}
            {(interval || byKind) && <div>第 {previous.minute} → {state.minute} 分 · 共 {state.minute - previous.minute} 分钟</div>}
            {interval ? <>
              <div>损失 {interval.hp} 点 · 被歼 {interval.units} 支</div>
              <div>区间平均 {interval.rate > 0 && interval.rate < 0.01 ? '不足 0.01' : Number(interval.rate.toFixed(2))} 点 / 战场分钟</div>
            </> : <div>{!previous ? '首帧无前序记录' : previous.minute === state.minute
              ? '同分钟留存帧，不计算速率' : '缺少同一起点的有效累计记录'}</div>}
            {byKind ? (
              <table className="replay-kind-loss" aria-label={`我方第 ${previous.minute} 至 ${state.minute} 分钟兵种新增战损`}>
                <thead><tr><th scope="col">本段新增</th><th scope="col">步兵</th><th scope="col">骑兵</th><th scope="col">炮兵</th></tr></thead>
                <tbody>
                  <tr><th scope="row">兵力损失</th>{byKind.map((r, i) => <td key={i}>{r.hp} 点</td>)}</tr>
                  <tr><th scope="row">被歼部队</th>{byKind.map((r, i) => <td key={i}>{r.units} 支</td>)}</tr>
                </tbody>
              </table>
            ) : previous && state.minute > previous.minute && (
              <div className="replay-kind-note">{gap ? '中间帧已精简，不计算兵种增量' : '兵种记录不全或起点不同，无法比较'}</div>
            )}
          </section>
          <section className="replay-lead" aria-label="比分反超">
            <strong>比分反超 · {changes.length}</strong>
            <button type="button" disabled={!prior} onClick={() => prior && seek(prior.index)}>上次反超</button>
            <button type="button" disabled={!next} onClick={() => next && seek(next.index)}>下次反超</button>
            {lastReplay && (
              <button type="button" onClick={() => seek(lastReplay.start)}>
                末次反超 <time>{day(lastReplay.minute, state.theater)} {clock(lastReplay.minute)}</time> · 定位前一帧
              </button>
            )}
            {current && <div aria-live="polite">
              <b>{names[current.side]}反超</b> · {names.blue} / {names.red}
              <p>第 {current.before.minute} 分 {current.before.blue}∶{current.before.red} → 第 {current.minute} 分 {current.blue}∶{current.red}</p>
              {current.before.index !== lastReplay?.start && (
                <button type="button" onClick={() => seek(current.before.index)}>回看反超前比分</button>
              )}
            </div>}
            <small>按留存帧观察控制分，无法确定实际反超时刻。</small>
          </section>
          <Headquarters frames={frames} index={index} seekAt={seekAt} />
          <ArmyPlans state={state} side={side} frames={frames} index={index} changes={armyChanges} seek={seek} locate={(at) => {
            setPlaying(false)
            setInspected(null)
            moveMap('locate', at)
          }} />
          <section className="replay-reports" aria-labelledby="replay-reports-title">
            <header><h2 id="replay-reports-title"><BookOpen size={15} /> 战报</h2><small>截至当前帧 · 最近 {REPORT_LIMIT} 条</small></header>
            <ReportFilter value={category} onChange={setCategory} />
            {reports.length ? <ol key={category}>
              {reports.map(({ event, frameIndex, key }) => {
                const frame = frames[frameIndex].state
                const at = event.at
                return <li key={key}>
                  <button type="button" onClick={() => {
                    if (at !== undefined && frames[frameIndex].state.cells[at]) {
                      seekAt(frameIndex, at)
                    } else seek(frameIndex)
                  }}>
                    <ReportStamp minute={event.minute} theater={frame.theater}
                      locate={at != null && at >= 0 && at < frame.width * frame.height} frameMinute={frame.minute} />
                    <span>{event.text}</span>
                  </button>
                  <ReportCalculation calc={event.calc} />
                </li>
              })}
            </ol> : <p className="replay-empty">{category === 'all' ? '本段暂无战报' : '截至当前帧暂无此类战报'}</p>}
          </section>
        </aside>
      </div>
    </main>
  )
}

export default function Replay({ frames, side, close }: { frames: Frame[]; side: Side; close: () => void }) {
  if (!frames.at(-1)?.state.winner) return null
  return <ReplayArchive frames={frames} side={side} close={close} />
}
