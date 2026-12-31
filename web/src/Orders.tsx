import { OfficerBar, RecruitCheck } from './Staff'
import { canCommand } from './formation'
import { createPortal } from 'react-dom'
import { Reinforcement } from './Reinforcement'
import { useContext, useEffect, useMemo, useRef, useState, type ButtonHTMLAttributes } from 'react'
import { SupplyConnection, SupplyLabel } from './SupplyLabel'
import {
  Binoculars,
  Check,
  ChevronRight,
  Crosshair,
  Flag,
  Footprints,
  MoveLeft,
  Shield,
  Square,
  Target,
  TriangleAlert,
  X,
} from 'lucide-react'
import type { Room, Side, State, Unit, Kind } from './types'
import { appliedVersion, type SendCommand, type Receipt, type Tactic, type ExpectedBarrage } from './session'
import { clock, day, coords, grounds, kinds, Modal } from './common'
import { supplyObstacle } from './map/supplyObstacle'
import { estimateSupply } from './map/operations'
import './supply-status.css'
import './march-stops.css'
import './barrage-risk.css'
import { barrageRisk } from './map/barrageRisk'
import { playCue } from './sound'
import { marchEstimate, marchLanding } from './march'
import { inspectPassage } from './passThrough'
import { distantPassage } from './map/distantPassage'
import { status } from './map/unitStatus'
import { recentMarchStop } from './map/marchHistory'

type Mode = 'move' | 'withdraw' | 'barrage'
type Intent =
  | { mode: 'move' | 'withdraw' }
  | { mode: 'barrage'; automatic: boolean; expectedAutoUntil: number | null; aim?: number }
const actionByKind = { infantry: 'dig', cavalry: 'scout', artillery: 'barrage' } as const
const labels = {
  dig: '构筑工事',
  scout: '展开侦察',
  barrage: '区域炮击',
  withdraw: '脱离交战',
  cancel: '解除姿态',
  move: '行军',
}
const retargetHint = '手动改瞄将重新校射 8 分钟，不重复消耗补给。冷却从改瞄起重计 30 分钟。注意避开友军。'
const tacticCost = { infantry: 0, cavalry: 15, artillery: 25 }
const artilleryRange = '直射 1–3 格，区域炮击 2–4 格'
const explain = {
  infantry: '原地构筑 30 分钟，完成后减少所受伤害。移动会放弃工事。',
  cavalry: '原地侦察 45 分钟，视野扩大 2 格。消耗 15 补给，90 分钟后可再用。',
  artillery: artilleryRange + '，8 分钟落弹，耗 25 补给，冷却 30 分钟。',
}
export { status }
export function distance(a: number, b: number, width: number) {
  const y1 = Math.floor(a / width),
    y2 = Math.floor(b / width)
  const x = (a % width) - Math.floor(y1 / 2) - (b % width) + Math.floor(y2 / 2)
  return Math.max(Math.abs(x), Math.abs(y1 - y2), Math.abs(x + y1 - y2))
}
function place(s: State, at: number) {
  const c = s.cells[at]
  return c.name || grounds[c.terrain] + ' ' + coords(at, s.width)
}
function waitFor(u: Unit, minute: number) {
  if (u.kind === 'infantry') return ''
  const wait = (u.readyAt ?? 0) - minute
  if (wait > 0) return '整备 ' + wait + ' 分'
  return u.supply < tacticCost[u.kind] ? '补给不足' : ''
}
function stanceHint(u: Unit, minute: number) {
  if (u.stance === 'dig') return minute < (u.until ?? 0) ? ' · 解除会放弃构筑进度' : ' · 解除会失去工事防护'
  if (u.stance !== 'scout' && u.stance !== 'barrage') return ''
  // 作用时长与冷却分别计时。自动校射中仍可改瞄，不能按一般冷却禁用。
  const left = (u.readyAt ?? 0) - minute
  const cancel = u.autoAim ? '停止会关闭自动炮击，' : '解除后'
  return (left > 0 ? ' · 冷却余 ' + left + ' 分钟' : '') +
    ' · ' + cancel + '不退 ' + tacticCost[u.kind] + ' 补给' + (left > 0 ? '，冷却继续' : '')
}
function automaticStatus(s: State, gun: Unit) {
  const wait = waitFor(gun, s.minute)
  if (wait) return '自动炮击 · ' + wait
  const enemies = s.units.filter((u) => {
    const d = distance(gun.at, u.at, s.width)
    return u.side !== gun.side && d >= 2 && d <= 4
  })
  if (!enemies.length) return '直射 1–3 格 · 自动炮击等待 2–4 格目视目标'
  const friends = s.units.filter((u) => u.side === gun.side)
  const clear = enemies.filter((v) => !friends.some((u) => distance(u.at, v.at, s.width) <= 1))
  if (!clear.length) return '自动炮击 · 友军过近，暂缓开火'
  if (clear.every((v) => friends.some((u) => u.stance === 'barrage' && u.aim === v.at)))
    return '自动炮击 · 目标已由友军瞄准'
  return '自动炮击 · 发现可用目标，等待校射'
}
export function useOrders(room: Room, side: Side, send: SendCommand, notify: (m: string) => void, previewMarch?: import('./session').MarchPreview) {
  const { state: s } = room
  const [selection, setSelection] = useState<{ token: object; version?: number }>()
  const selectedRevision = selection?.version
  const [id, setId] = useState<string | null>(null)
  const [intent, setIntent] = useState<Intent | null>(null)
  const [aimed, setTarget] = useState<{ at: number; crossing: boolean } | null>(null)
  const sel = s.units.find(u => u.id === id && (u.side !== side || canCommand(s, side, u)))
  const own = sel?.side === side
  // 打开选点时锁定炮击方式与校射轮次。过期的这一帧就撤下目标和确认，不能转成收费炮击。
  const expired = intent?.mode === 'barrage' && own && !sel.routed && !s.winner && (
    intent.automatic !== !!sel.autoBarrage ||
    (intent.expectedAutoUntil === null
      ? !!sel.autoAim || sel.stance === 'barrage'
      : !sel.autoAim || sel.stance !== 'barrage' || sel.until !== intent.expectedAutoUntil ||
        s.minute >= intent.expectedAutoUntil || sel.aim !== intent.aim)
  )
  const mode = expired ? null : intent?.mode ?? null
  const target = expired ? null : aimed?.at ?? null
  function reset() {
    setIntent(null)
    setTarget(null)
  }
  function choose(unit?: Unit) {
    if (unit?.side === side && !canCommand(s, side, unit)) {
      notify('这是同盟友军，由友方指挥')
      unit = undefined
    }
    setId(unit?.id ?? null)
    setSelection(unit && { token: {}, version: room.rosterRevisions?.units[unit.id] })
    reset()
    if (unit) playCue('select')
  }
  useEffect(() => {
    if (!sel || sel.routed || s.winner) reset()
  }, [sel?.id, sel?.routed, s.winner])
  useEffect(() => {
    if (!expired) return
    reset()
    notify('炮击状态已变化，请重新选定目标')
  }, [expired])
  function routed() {
    if (!sel?.routed) return false
    notify('部队正在溃退，抵达己方城镇并重整后才能下令')
    return true
  }
  function aim(action: Mode) {
    if (own && !s.winner && !routed()) {
      if ((sel?.regroupUntil ?? 0) > s.minute && action !== 'withdraw') {
        notify('重整期间只可撤离')
        return
      }
      if (action === 'barrage') {
        const expectedAutoUntil = sel.autoAim ? sel.until : null
        if (expectedAutoUntil === undefined ||
            (expectedAutoUntil !== null && (expectedAutoUntil <= s.minute || sel.stance !== 'barrage'))) {
          notify('炮击状态已变化，请重新选定目标')
          return
        }
        setIntent({ mode: action, automatic: !!sel.autoBarrage, expectedAutoUntil, aim: sel.aim })
      } else setIntent({ mode: action })
      setTarget(null)
      playCue('select')
    }
  }
  const friendlyEnd = '友军格不能停驻，请重新点选友军借道'
  function passageTo(unit: Unit, at: number): ReturnType<typeof inspectPassage> | ReturnType<typeof distantPassage> {
    return distance(unit.at, at, s.width) > 1 ? distantPassage(s, unit, at) : inspectPassage(s, unit, at)
  }
  function command(action: Tactic | 'move' | ExpectedBarrage, at = -1) {
    if (!sel || !own || s.winner || routed()) return
    if ((sel.regroupUntil ?? 0) > s.minute && action !== 'withdraw' && action !== 'appoint') {
      notify('部队正在重整，可按 R 撤往相邻格')
      return
    }
    if ((action === 'move' || action === 'waypoint') && s.units.some(u => u.side === side && u.at === at && u.id !== sel.id)) {
      if (action === 'waypoint') {
        notify('追加途经点请选友军后方空格')
        return
      }
      const passage = passageTo(sel, at)
      if (sel.fighting) {
        notify('交战中，请使用撤离指令')
        return
      }
      if (typeof passage === 'string') {
        notify(passage)
        return
      }
      if ('command' in passage) {
        at = passage.command
        notify('借道预计落脚 ' + coords(passage.at, s.width))
      }
      action = 'pass-through'
    }
    const unitId = sel.id
    if (action === 'barrage' && mode !== 'barrage') return
    const expectedAutoUntil = action === 'barrage' && intent?.mode === 'barrage' ? intent.expectedAutoUntil : null
    const cmd = action === 'move' ? { type: 'order' as const, unitId, target: at }
      : typeof action === 'object'
      ? { type: 'tactic' as const, unitId, action: 'cancel-barrage' as const, target: -1 as const, expectedBarrage: action }
      : expectedAutoUntil !== null
      ? { type: 'tactic' as const, unitId, action: 'retarget-barrage' as const, target: at, expectedAutoUntil }
      : { type: 'tactic' as const, unitId, action, target: at }
    send(cmd, changes => setSelection(current => {
      if (!current || current.token !== selection?.token) return current
      const version = appliedVersion(current.version, changes[unitId])
      return version === current.version ? current : { ...current, version }
    }))
    reset()
  }
  // 以按下停止时的校射和本部版本为准。松手前切兵、换令或落弹，不能停止新任务。
  const stopSource = {
    token: selection?.token, barrage: sel?.stance === 'barrage', autoAim: !!sel?.autoAim,
    aim: sel?.aim, until: sel?.until, unitRevision: sel && room.rosterRevisions?.units[sel.id],
  }
  function stop(pressed = stopSource) {
    if (pressed.token !== stopSource.token) return
    if (pressed.barrage || stopSource.barrage) return controlBarrage(pressed, 'stop')
    command(sel?.stance ? 'cancel' : 'move')
  }
  // 改瞄与解除共用技能键，按住期间不能从一种操作变成另一种。
  function controlBarrage(pressed: typeof stopSource, key: 'special' | 'stop') {
    const { autoAim, aim: at, until, unitRevision } = pressed
    const retarget = key === 'special' && autoAim
    if (!pressed.barrage || !stopSource.barrage || autoAim !== stopSource.autoAim ||
        at === undefined || at !== stopSource.aim || at < 0 || at >= s.cells.length ||
        until === undefined || until !== stopSource.until || until <= s.minute ||
        unitRevision !== stopSource.unitRevision) {
      notify('炮击状态已变化，请重新核对后操作')
      return
    }
    if (retarget) return aim('barrage')
    if (unitRevision === undefined || !Number.isSafeInteger(unitRevision) || unitRevision < 1) {
      notify('未取得部队版本，无法停止炮击')
      return
    }
    command({ autoAim, aim: at, until, unitRevision })
  }
  function special(pressed = stopSource) {
    if (!sel || !own || s.winner || routed()) return
    if (pressed.token !== stopSource.token) return
    if (pressed.barrage || stopSource.barrage) return controlBarrage(pressed, 'special')
    const action = actionByKind[sel.kind]
    if (sel.stance === action) {
      command('cancel')
      return
    }
    const delay = waitFor(sel, s.minute)
    if (delay) {
      notify(delay)
      return
    }
    if (action === 'barrage') aim(action)
    else command(action)
  }
  function onCell(at: number, right: boolean, append = false) {
    const unit = s.units.find((u) => u.at === at)
    if (s.winner) {
      choose(unit)
      return
    }
    if (own && right && append && (!mode || mode === 'move')) {
      if ((room.rules ?? 0) < 5) notify('房间使用旧版规则，不能追加途经点')
      else command('waypoint', at)
      return
    }
    if (own && mode) {
      if (right && mode === 'move') {
        command('move', at)
        return
      }
      setTarget({ at, crossing: mode === 'move' && unit?.side === side && unit.id !== sel?.id })
      playCue('select')
      return
    }
    if (!right && unit) {
      choose(unit)
      return
    }
    if (!own) {
      if (right) notify('请先选中己方部队')
      else choose()
      return
    }
    if (right) command('move', at)
    else {
      if (routed()) return
      if ((sel?.regroupUntil ?? 0) > s.minute) {
        notify('部队正在重整，可按 R 撤往相邻格')
        return
      }
      aim('move')
      setTarget({ at, crossing: false })
    }
  }
  const range = target !== null && sel ? distance(sel.at, target, s.width) : 0
  const occupied = target !== null ? s.units.find((u) => u.at === target) : null
  const crossing = !!aimed?.crossing
  const passage = useMemo(() => crossing && sel && target !== null ? passageTo(sel, target) : null,
    [s, crossing, sel, target])
  const exit: { at: number; count: number; path?: number[] } | null = typeof passage === 'string' ? null : passage
  let invalid = ''
  if (target !== null && mode) {
    if (mode === 'barrage') {
      if (range < 2 || range > 4) invalid = '炮击射程为 2 到 4 格'
      else if (occupied?.side === side) invalid = '该格有友军'
    } else if (s.cells[target].terrain === 'river') invalid = '河面无法通行，请改走桥梁'
    else if (mode === 'withdraw' && (range !== 1 || occupied)) invalid = '请选择相邻的空格撤离'
    else if (mode === 'move' && sel?.fighting) invalid = '交战中，请使用撤离指令'
    else if (crossing) {
      if (typeof passage === 'string') invalid = passage
    } else if (occupied?.side === side) invalid = occupied.id === sel?.id ? '请选择其他格作为终点' : friendlyEnd
  }
  // 每次左键选点、换兵、移格和重连都换令牌，旧回包在新帧渲染时立即失效。
  const connection = useContext(SupplyConnection)
  const marchId = mode === 'move' && own && !invalid && !crossing && !sel.routed &&
    (sel.regroupUntil ?? 0) <= s.minute && !s.winner ? sel.id : undefined
  const from = sel?.at
  const token = useMemo(() => ({}), [room.code, side, connection, marchId, from, aimed, previewMarch])
  const [estimate, setEstimate] = useState<{ token: object; path?: number[]; text: string }>()
  useEffect(() => {
    if (!previewMarch || !marchId || from === undefined || target === null) return
    return previewMarch(marchId, from, target, s.cells.length, result => {
      setEstimate('error' in result ? { token, text: result.error } : {
        token, path: result.path,
        text: '按已知情况估算 ' + result.path.length + ' 格 · 整格基础 ' + result.minutes + ' 分钟（未扣进度）',
      })
    })
  }, [token, previewMarch, marchId, from, target, s.cells.length])
  const march = exit?.path && !invalid
    ? { path: exit.path, text: '借道 ' + exit.path.length + ' 格' }
    : estimate?.token === token ? estimate : undefined
  const risk = mode === 'barrage' && own && target !== null && !invalid
    ? barrageRisk(s, side, target) : null
  const [review, setReview] = useState<{ aim: typeof aimed; key: string } | null>(null)
  const reviewed = !!review && review.aim === aimed && review.key === risk?.key
  // 即使友军离开后又回到原格，也必须重新确认。
  useEffect(() => { setReview(null) }, [aimed, risk?.key, id])
  function confirm() {
    if (target === null || !mode || invalid) return
    if (risk?.count && !reviewed) {
      setReview({ aim: aimed, key: risk.key })
      return
    }
    command(mode, target)
  }
  function key(k: string) {
    if (k === 'escape') {
      if (mode) reset()
      else choose()
      return
    }
    if (!own || !sel || s.winner) return
    if (k === 'q') special()
    if (k === 's') stop()
    if (k === 'r') aim('withdraw')
    if (k === 'enter') confirm()
  }
  return { sel, march, selectedRevision, own, choose, mode, aim, reset, confirm, risk, reviewed, special, command, stop, stopSource, target, range, invalid, crossing, exit, onCell, key }
}
type Orders = ReturnType<typeof useOrders>

function useOrderPress(source: Orders['stopSource'], run: Orders['stop']): ButtonHTMLAttributes<HTMLButtonElement> {
  const press = useRef<Orders['stopSource'] | undefined>(undefined)
  return {
    onPointerDown(e) { if (e.button === 0 && e.isPrimary) press.current = source },
    onPointerCancel() { press.current = undefined },
    onKeyDown(e) {
      if (e.key !== 'Enter' && e.key !== ' ') return
      if (e.repeat) e.preventDefault()
      else press.current = source
    },
    onClick() {
      const pressed = press.current
      press.current = undefined
      run(pressed)
    },
  }
}

function Portrait({ kind }: { kind: Kind }) {
  return <div className={'portrait ' + kind} aria-hidden="true" />
}
function SupplyStatus({ unit, roomCode, side, troops, select, state, focus }: {
  roomCode: string
  side: Side
  unit: Unit
  troops: Unit[]
  select: (unit: Unit) => void
  state: State
  focus: (at: number) => void
}) {
  const [open, setOpen] = useState(false)
  // 只采用己方快照里的断供标记，不根据可见敌军推断封锁位置。
  const connectionId = useContext(SupplyConnection)
  const isolated = troops.filter(v => v.cutOff)
  const next = isolated.length ? isolated[(isolated.findIndex(v => v.id === unit.id) + 1) % isolated.length] : undefined
  const locate = () => {
    if (!next) return
    setOpen(false)
    select(next)
  }
  // 估算路线从己方据点开始。断供时不猜测断点，也不沿用上一帧的来源。
  const source = open && !unit.cutOff ? estimateSupply(state, unit).route[0] : undefined
  const obstacle = useMemo(() => open ? supplyObstacle(state, side, unit) : null, [open, state, side, unit])
  const obstacleAt = obstacle?.at
  const label = unit.cutOff ? '断供' : '补给畅通'
  return (
    <>
      <div className="supply-status" data-cut={!!unit.cutOff}>
        <button onClick={() => setOpen(true)} aria-haspopup="dialog" title="查看补给影响与救援方法">
          {unit.cutOff && <TriangleAlert size={13} />}
          <SupplyLabel connectionId={connectionId} roomCode={roomCode} side={side} unit={unit} />
        </button>
        {next && next.id !== unit.id && (
          <button onClick={locate} aria-label="定位下一支断供部队" title={'定位断供部队 · ' + next.name}>
            <ChevronRight size={15} />
          </button>
        )}
      </div>
      {open && createPortal(
        <Modal title="补给与救援" close={() => setOpen(false)}>
          <div className="modal-body supply-brief">
            <strong>{unit.name} · {label} · 库存 {unit.supply}/100</strong>
            <p>{unit.cutOff
              ? '每 5 分钟额外消耗 1 点补给。休整时补给和士气停止恢复，组织每轮只恢复 2 点。'
              : '已接通己方据点。休整时每 5 分钟恢复 2 点补给和士气，在己方据点各恢复 4 点。正常休整每轮恢复 6 点组织。'}</p>
            {obstacleAt !== undefined ? (
              <div className="supply-source" key={obstacleAt}>
                <span>{obstacle?.text} · {state.cells[obstacleAt].name || grounds[state.cells[obstacleAt].terrain]}（{coords(obstacleAt, state.width)}）
                  <small>已知障碍阻断所有通路。仅标出其中一处，清除后仍可能断供。</small>
                </span>
                <button type="button" onClick={() => {
                  setOpen(false)
                  focus(obstacleAt)
                }}>定位障碍</button>
              </div>
            ) : obstacle && <p>{obstacle.text}</p>}
            {source !== undefined && (
              <div className="supply-source">
                <span>估算补给源 · {state.cells[source].name || grounds[state.cells[source].terrain]}（{coords(source, state.width)}）
                  <small>仅按可见情报估算，实际补给可能来自其他据点。</small>
                </span>
                <button type="button" onClick={() => {
                  setOpen(false)
                  focus(source)
                }}>定位据点</button>
              </div>
            )}
            <strong>如何保住补给线</strong>
            <p>从己方据点向部队打通连续陆路。河面和敌军驻扎格会断路，过河要走桥。</p>
            <p>两支或更多敌军同时邻接无人驻守的空格时，补给无法通过。己方据点和驻军能保住该格的通路。</p>
            {unit.cutOff && unit.side === side && !state.cells.some(c => c.objective && c.owner === side)
              ? <p><strong>暂无补给源</strong> · 我方未控制任何据点。先夺取一处据点，再打通通往本部的陆路。</p>
              : <p>优先派预备队守住桥头或缺口，也可让断供部队向己方据点靠拢。迷雾中可能看不到封锁者。</p>}
            <strong>我方断供 {isolated.length} 支</strong>
            {next && <button className="primary" onClick={locate}>
              {next.id === unit.id ? '定位本部' : '定位下一支'} · {next.name}
            </button>}
          </div>
        </Modal>, document.body
      )}
    </>
  )
}

function marchTime(s: State, duration: number) {
  const arrival = s.minute + duration
  const date = day(arrival, s.theater)
  return (date === day(s.minute, s.theater) ? '' : date + ' ') + clock(arrival)
}

// 本段包含友军格和落脚格，只提示移动消耗，不预估途中补给恢复或战斗损耗。
function passageCost(count: number, supply: number) {
  const cost = count + 1
  return '落脚扣补给 ' + cost + (supply < cost ? '（不足扣至 0，仍可行军）' : '')
}

function MarchStops({ s, stops, arrival, estimate, focus }: {
  s: State
  stops: number[]
  arrival: string
  estimate: string
  focus: (at: number) => void
}) {
  return (
    <details className="march-estimate march-stops">
      <summary title={estimate}>
        <span>{estimate}</span>
        <b>路线清单 · {stops.length}</b>
      </summary>
      <div className="march-stop-list" role="group" aria-label="行军路线">
        {stops.map((at, i) => {
          const cell = s.cells[at]
          const label = (cell.name || grounds[cell.terrain]) + ' ' + coords(at, s.width)
          return (
            <button type="button" key={i + '-' + at} title={'定位 ' + label} onClick={() => focus(at)}>
              <span>{i ? '续站 ' + i : stops.length > 1 ? '本段终点' : '目的地'} · {label}</span>
              <small>{i ? '抵达前站后寻路' : arrival}</small>
            </button>
          )
        })}
      </div>
    </details>
  )
}

export function CommandStrip({
  firstMove,
  compactTip,
  orders: o,
  room,
  side,
  receipt,
  focus,
  isHost,
  fold,
  showReplay,
}: {
  firstMove: boolean
  compactTip: boolean
  orders: Orders
  room: Room
  side: Side
  receipt: Receipt | null
  focus: (at: number) => void
  isHost: boolean
  fold?: () => void
  showReplay: () => void
}) {
  const { state: s, speed } = room
  const { sel: u, target, mode } = o
  // 确认后推进按钮会出现在原位，只拦截同一部队同位置的快速连点。
  const stopPress = useOrderPress(o.stopSource, o.stop)
  const specialPress = useOrderPress(o.stopSource, o.special)
  const troops = s.units.filter(v => canCommand(s, side, v))
  const enemies = s.units.length - troops.length
  const goals = s.cells.flatMap((c, at) => (c.objective ? [{ ...c, at }] : []))
  const middle = Math.floor(s.height / 2) * s.width + Math.floor(s.width / 2)
  const engagedGoal = s.battles?.find((b) => b.combined && s.cells[b.at]?.objective)?.at
  const open = goals
    .filter((g) => g.owner !== side)
    .sort(
      (a, b) =>
        Number(b.at === engagedGoal) - Number(a.at === engagedGoal) ||
        Number(!!a.owner) - Number(!!b.owner) ||
        distance(a.at, middle, s.width) - distance(b.at, middle, s.width),
    )[0]
  const pick =
    troops
      .filter((v) => v.kind === 'cavalry')
      .sort((a, b) => (open ? distance(a.at, open.at, s.width) - distance(b.at, open.at, s.width) : 0))[0] ??
    troops[0]
  const contact = s.units.find((v) => v.side !== side)
  if (s.winner)
    return (
      <section className="brief-dock">
        <Flag />
        <div>
          <h3>战役结束 · 战场已解密</h3>
          <p>查看全图战况，或回到你当时能看见的战场。</p>
        </div>
        <button onClick={showReplay}>
          战役复盘 <ChevronRight />
        </button>
      </section>
    )
  if (!u) {
    const start = s.minute === 0 && open
    const headline = start
      ? '首要任务 · ' + place(s, open.at)
      : enemies
        ? '发现 ' + enemies + ' 支敌军'
        : '战场侦察'
    const text =
      start && engagedGoal === open.at
        ? '按 Z 拉近交战点，J 看夹击方向。预览并确认战区编组后选军，Ctrl 加右键指定集火。'
        : start
          ? (room.rules ?? 0) >= 5
            ? '框选部队，按 F 画防线或 A 画进攻线。按住 Shift 从空地拖画下一阶段。'
            : '框选部队，按 F 画防线或 A 画进攻线。松开执行，房主点播放开始。'
          : contact
            ? '点敌军看估计兵力。炮兵' + artilleryRange + '。'
            : '深色区域在观察范围外。派骑兵前出，再点「展开侦察」获取敌情。'
    return (
      <section className="brief-dock" data-opening={firstMove ? compactTip ? 'compact' : 'full' : undefined}>
        <Portrait kind={pick.kind} />
        <div>
          <h3>{headline}</h3>
          <p>{firstMove ? '点己方军标，再点空地确认行军' : text}</p>
        </div>
        {open && (
          <button className="pin-goal" onClick={() => focus(open.at)}>
            <Target />
            定位目标
          </button>
        )}
        <button
          onClick={() => {
            o.choose(pick)
            focus(pick.at)
          }}
        >
          选中{pick.name}
          <ChevronRight />
        </button>
      </section>
    )
  }
  if (!o.own)
    return (
      <section className="brief-dock enemy-card">
        <Crosshair />
        <div>
          <h3>
            敌军 · {kinds[u.kind]}　{place(s, u.at)}
          </h3>
          <p>
            目测兵力 {Math.max(1, u.hp - 24)}–{u.hp}% 。番号、补给和后续行动未知。
          </p>
        </div>
        <button onClick={() => o.choose()}>
          取消选中 <X />
        </button>
      </section>
    )
  const active = !u.autoAim && u.stance === actionByKind[u.kind]
  const unitStatus = status(u, s.minute, speed)
  const stop = unitStatus === '待命' && !mode ? recentMarchStop(s, u.id) : undefined
  const Special = u.kind === 'infantry' ? Shield : u.kind === 'cavalry' ? Binoculars : Crosshair
  const cooldown = u.autoAim ? '' : waitFor(u, s.minute)
  const remaining = (u.until ?? 0) - s.minute
  const r = receipt && 'unitId' in receipt.order && receipt.order.unitId === u.id ? receipt : null
  const end = u.path?.at(-1)
  // 与防线缺口提示一样，只看友军和目视敌军。借道只看连续友军之后的第一格，远端另算。
  const known = s.units.filter(v => v.side === side || s.visible?.[v.at] === true)
  const reorg = (u.regroupUntil ?? 0) > s.minute
  const recoveryFire = mode || u.kind !== 'artillery' ? ''
    : u.routed ? '自动炮击已关闭，抵城重整时可手动开启'
    : !reorg ? ''
    : u.autoBarrage ? '自动炮击已开启，重整期间不射击'
    : '自动炮击已关闭，可手动开启'
  const canBorrow = !u.routed && u.stance !== 'withdraw' && !reorg
  const landing = canBorrow ? marchLanding(u, known) : undefined
  const march = marchEstimate(s.cells, u, landing?.count)
  const exit = u.path?.[landing?.count ?? 0]
  const enemyAhead = exit !== undefined && known.some(v => v.at === exit && v.side !== side)
  const occupied = end !== undefined && known.some(v => v.id !== u.id && v.at === end)
  const readout = s.battles?.find((b) => b.unitId === u.id)
  const armyPlan = s.armies?.find(a => a.side === side && a.mode !== 'idle' &&
    a.members.includes(u.id) && !a.manual?.includes(u.id))
  const planPaused = armyPlan?.paused
  // 自动调度的炮兵接敌时可改为校射。独立或手操路线只暂缓自动炮击，仍可直射。
  const fireHold = u.kind === 'artillery' && u.autoBarrage && end !== undefined &&
    !armyPlan && !u.routed && !reorg && !u.stance ? ' · 保留路线，自动炮击暂缓，仍可直射' : ''
  // 遭受炮击也可能标为交战。只有本部主动开火才能据此判断停步。
  let obstacle = ''
  if (enemyAhead) obstacle = landing ? '借道出口有目视敌军' : '下一格有目视敌军'
  else if (landing && exit === undefined) {
    obstacle = u.progress === 1 ? '友军占满，等待落脚，目标仍保留'
      : readout || planPaused ? '本段友军占满' : '友军占满，仍可能接近'
  } else if (!canBorrow && known.some(v => v.at === exit)) obstacle = '下一格被占，暂不估时'
  const halt = '主动开火时停步，本段进度清零，路线保留'
  const caution = readout ? '主动开火时暂停行军'
    : planPaused ? '集团军计划已暂停'
    : u.fighting ? '仅受击不强制停步，暂不估时'
    : exit !== undefined && s.visible?.[exit] === false ? '落脚格在视野外，暂不估时'
    : ''
  const legHint = [obstacle, caution].filter(Boolean).join(' · ')
  const arrival = legHint || (occupied ? '终点被占，暂不估时'
    : (u.waypoints?.length ? '本段预计 ' : '预计 ') + marchTime(s, march.total) + ' 抵达')
  const land = (room.rules ?? 0) >= 5
  const tail = u.waypoints?.length ?? 0
  const pausedMarch = speed === 0 && end !== undefined && !s.winner && !legHint && !occupied
  const marchLabel = pausedMarch
    ? isHost ? '已接令 · 点「恢复」或按空格' : '已接令 · 等待房主推进'
    : speed && !legHint ? '行军中' : '已接令'
  const touch = window.matchMedia('(pointer: coarse)').matches
  const msg = mode
    ? target === null
      ? mode === 'withdraw'
        ? '选择相邻空格撤离，途中仍会受击'
        : mode === 'barrage'
          ? u.autoAim
            ? retargetHint
            : explain.artillery
          : touch ? '点目标再确认行军 · 点友军预览借道'
            : '左键友军预览借道，右键直接借道'
      : o.invalid ||
        (o.exit
          ? (o.exit.path ? '借道 ' + o.exit.path.length + ' 格' : '跨越 ' + o.exit.count + ' 支友军') + ' · 落脚 ' + place(s, o.exit.at) +
            (s.cells[o.exit.at].name ? ' ' + coords(o.exit.at, s.width) : '') +
            (o.exit.path ? '' : ' · ' + passageCost(o.exit.count, u.supply)) +
            (s.visible?.[o.exit.at] === false ? ' · 视野外，按已知敌情预计' : '')
          : place(s, target) + ' · ' + (o.march?.text ?? (o.range + ' 格')) + (s.visible?.[target] === false ? ' · 视野外' : '') +
            (mode === 'withdraw' ? ' · 途中仍会受击' : '') +
            (mode === 'barrage' && u.autoAim ? ' · 改瞄不重复消耗补给' : ''))
    : r?.status === 'rejected' || r?.status === 'awaiting'
      ? r.message
      : reorg
        ? '重整还需 ' + (u.regroupUntil! - s.minute) + ' 分钟 · 可按 R 撤至相邻空格'
        : u.stance
          ? status(u, s.minute, speed) +
            (remaining > 0 ? ' · 余 ' + remaining + ' 分钟' : '') +
            (u.stance === 'barrage' ? ' · ' + place(s, u.aim!) : '') + stanceHint(u, s.minute)
          : u.autoBarrage && end === undefined
            ? automaticStatus(s, u)
            : readout
              ? '正面 ' +
                readout.width +
                ' · ' +
                [
                  readout.supporting ? '超宽支援' : '',
                  readout.flank ? '夹击' : '',
                  readout.combined ? '步炮协同' : '',
                  '战术与组织效率 ' + readout.power + '%（未计兵力）',
                ]
                  .filter(Boolean)
                  .join(' · ') + (end !== undefined ? ' · ' + halt : '') + fireHold
              : u.fighting && end === undefined
                ? '正在交战，若要移动请先选择撤离'
                : end !== undefined
                  ? marchLabel +
                    ' → ' +
                    place(s, end) +
                    ' · ' + arrival + fireHold +
                    (tail ? ' · 后续 ' + tail + ' 站' : land && !pausedMarch ? ' · Shift + 右键续行' : '')
                  : planPaused ? '集团军计划已暂停'
                  : u.cutOff
                    ? '补给中断，向己方据点靠拢'
                    : touch ? '点目标格，再点「确认行军」'
                      : '左键点目标格再确认 · 右键直接行军' + (land ? ' · Shift + 右键续行' : '')
  return (
    <section className="command-dock" data-full={u.hp === 100}>
      <Portrait kind={u.kind} />
      <div className="readout">
        <div className="readout-name">
          <h3>{u.name}</h3>
          <span>
            {kinds[u.kind]} · {unitStatus}
          </span>
          <SupplyStatus key={u.id} roomCode={room.code} side={side} state={s} focus={focus} unit={u} troops={troops} select={v => {
            o.choose(v)
            focus(v.at)
          }} />
          {!mode && !s.winner && <RecruitCheck key={'recruit-' + u.id} state={s} side={side} at={u.at} />}
          {fold && <button className="fold-orders" onClick={fold} title="保留选择，收起命令" aria-label="收起命令">收起</button>}
          <button className="deselect" aria-label="取消选中" onClick={() => o.choose()}>
            <X size={16} />
          </button>
        </div>
        {end === undefined ? (
          <small className="march-estimate" data-idle>
            {kinds[u.kind]} · 本格{grounds[march.terrain]} · 基础 {march.duration} 分钟
          </small>
        ) : (
          <MarchStops key={u.id} s={s} stops={[end, ...(u.waypoints ?? []).slice(0, 6)]}
            focus={focus} arrival={arrival}
            estimate={legHint || (landing?.at !== undefined
              ? '借道 ' + landing.count + ' 格 · ' + passageCost(landing.count, u.supply) + ' · 预计 ' + marchTime(s, march.remaining) +
                ' 落脚 ' + place(s, landing.at) + '（余 ' + march.remaining + ' 分）'
              : kinds[u.kind] + ' · 下一格' + grounds[march.terrain] + (march.road ? '沿路' : '') +
                ' · ' + march.duration + ' 分钟，余 ' + march.remaining + ' 分')} />
        )}
        <div className={'vitals' + (land ? ' land-vitals' : '')}>
          {[
            ['兵力', u.hp],
            ...(land ? [['组织', 100 - (u.disruption ?? 0)]] : []),
            ['士气', u.morale],
            ['补给', u.supply],
          ].map(([t, v]) => (
            <div key={t}>
              <span>
                {t}
                <b>{v}</b>
              </span>
              <div>
                <i style={{ width: v + '%' }} />
              </div>
            </div>
          ))}
        </div>
        <OfficerBar unit={u} state={s} appoint={(n) => o.command('appoint', n)} />
        {(s.funds?.[side] !== undefined || u.routed) && (
          <Reinforcement state={s} side={side} unit={u} receipt={receipt}
            reinforce={(_, amount) => o.command('reinforce', amount)} />
        )}
      </div>
      <div className="issuing">
        {troops.some(v => v.id !== u.id && v.name === u.name) && (
          <code style={{ display: 'block', wordBreak: 'break-all', fontSize: 'min(12px, 3.15vw)', lineHeight: 1.3 }}>#{u.id}</code>
        )}
        <div className="command-keys">
          <button
            aria-label="行军"
            title="单击选择目标，或右键目标格行军"
            disabled={u.routed || reorg}
            aria-pressed={mode === 'move'}
            onClick={() => o.aim('move')}
          >
            <Footprints />
            行军<kbd>右键</kbd>
          </button>
          <button
            aria-pressed={active || mode === 'barrage'}
            className="special"
            title={u.autoAim ? retargetHint : explain[u.kind]}
            disabled={u.routed || reorg || (!active && !!cooldown)}
            aria-label={active ? '解除姿态' : u.autoAim ? '手动改瞄' : labels[actionByKind[u.kind]]}
            {...specialPress}
          >
            <Special />
            {active ? '解除姿态' : u.autoAim ? '手动改瞄' : cooldown || labels[actionByKind[u.kind]]}
            <kbd>Q</kbd>
          </button>
          <button aria-label="撤离" disabled={u.routed} aria-pressed={mode === 'withdraw'} onClick={() => o.aim('withdraw')}>
            <MoveLeft />
            撤离<kbd>R</kbd>
          </button>
          <button
            aria-label="停止行军"
            {...stopPress}
            disabled={u.routed || reorg || (!u.path?.length && !u.stance)}
          >
            <Square />
            停止<kbd>S</kbd>
          </button>
        </div>
        <div
          className={'action-readback ' + (o.invalid || (!mode && r?.status === 'rejected') ? 'rejected' : '')}
          role="status"
          data-passage={o.exit ? true : undefined}
          data-barrage-risk={!!o.risk}
        >
          <span>
            {u.routed
              ? u.routTo === undefined ? '溃退中 · 等待可用的己方城镇' : '溃退至 ' + place(s, u.routTo) + ' 后重整'
              : msg}
            {recoveryFire && (
              <>
                {u.routed && (r?.status === 'rejected' || r?.status === 'awaiting') && ' · ' + r.message}
                <span style={{ display: 'inline-block' }}> · {recoveryFire}</span>
              </>
            )}
            {o.risk && (
              <>
                {o.risk.count > 0 && <strong style={{ display: 'inline-block' }}> · 可能误伤 {o.risk.count} 支友军</strong>}
                <strong>校射期间进入目标格或邻格的友军也可能受伤。{o.reviewed && <span style={{ whiteSpace: 'nowrap' }}>回车确认</span>}</strong>
              </>
            )}
          </span>
          {mode ? (
            <div>
              {o.reviewed && (
                <button key="risk" className="confirm-action accept-barrage" onClick={e => {
                  if (e.detail <= 1) o.confirm()
                }}>仍要炮击</button>
              )}
              <button key="cancel" onClick={o.reset}>取消</button>
              {target !== null && !o.reviewed && (
                <button key={o.exit?.at} className="confirm-action" disabled={!!o.invalid} onClick={e => {
                  if (e.detail <= 1) o.confirm()
                }}>
                  <Check size={13} />
                  确认{o.crossing ? '跨越' : labels[mode]}
                </button>
              )}
            </div>
          ) : tail > 0 ? (
            <button title="撤回最后一个途经点 · Ctrl + Z" onClick={() => o.command('undo-waypoint')}>
              撤回末站
            </button>
          ) : null}
        </div>
        {stop && (
          <small className="march-history">
            <time>停军历史 · {day(stop.minute, s.theater).slice(5)} {clock(stop.minute)}</time>
            {stop.text}{!armyPlan && end === undefined && ' 继续前往原目标需重新下令。'}
          </small>
        )}
      </div>
    </section>
  )
}
