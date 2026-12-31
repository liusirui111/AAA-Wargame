import { Fragment, useMemo } from 'react'
import { useTownThreat } from './townThreat'
import { ArrivalJoin } from './ArrivalJoin'
import { LayoutMenu, useBattleLayout } from './BattleLayout'
import { gameUrl, WindowControl } from './Desktop'
import { TownList, TownRecruitment } from './Staff'
import { RallyBar, useRally } from './Rally'
import { SpeedInput } from './SpeedInput'
import { canCommand, useFormation } from './formation'
import { conditions, independentIdle, rankings, unitList } from './map/unitList'
import { marchBlockers } from './map/blockedMarch'
import { arrivals, type Arrivals } from './map/arrivals'
import { CommandDesk, useMission } from './CommandDesk'
import { CombatReading, Engagements, sectorsOfFire } from './Engagements'
import { Casualties } from './Casualties'
import { ArmyBadge, DrawBanner, FormationBar, FormationDock } from './FormationDock'
import { useState, useEffect, useLayoutEffect, useRef } from 'react'
import {
  BookOpen,
  Compass,
  Coins,
  ChevronRight,
  Copy,
  Crosshair,
  Flag,
  List,
  LogOut,
  Pause,
  PanelRightClose,
  PanelRightOpen,
  Play,
  Radio,
  ScrollText,
  Swords,
  Binoculars,
  History,
  TriangleAlert,
  Users,
  X,
} from 'lucide-react'
import { Board } from './Preview'
import { useTeamPing } from './TeamPing'
import type { TeamSignal } from './session'
import { Brand, Modal, SoundSwitch, clock, day, coords, kinds, grounds } from './common'
import StrategyMap from './StrategyMap'
import { factionFor, goalSummary, opposing, resolveSettlement, sectorFor, sectorsFor, situation } from './victory'
import { StrategyButton, SurrenderDialog, VictoryPanel, VictoryScore, VoteBanner, surrenderStatus } from './VictoryPanel'
import type { Kind, Room, Unit, Side } from './types'
import { CommandStrip, status, useOrders } from './Orders'
import { ReportFilter } from './ReportFilter'
import { ReportStamp, ReportCalculation } from './ReportStamp'
import { unitReports, type ReportCategory } from './map/reportFilter'
import Replay, { useChronicle } from './Replay'
import { playCue } from './sound'
import type { Command, Receipt } from './session'
import './battle.css'
import './blocked-march.css'
import './command.css'

interface Props {
  room: Room
  signal: TeamSignal | null
  receipt: Receipt | null
  id: string
  send: (cmd: Command) => void
  previewMarch?: import('./session').MarchPreview
  exit: (leave: boolean) => void
  manual: () => void
  notify: (s: string) => void
}
function Mark({ unit }: { unit: Unit }) {
  return (
    <div className={'symbol ' + unit.side}>
      <svg viewBox="0 0 32 20" width="28" height="18" fill="none" stroke="currentColor">
        <rect x="1" y="1" width="30" height="18" />
        {unit.kind === 'artillery' ? (
          <circle cx="16" cy="10" r="4" fill="currentColor" />
        ) : (
          <path d="M1 19L31 1" />
        )}
        {unit.kind === 'infantry' && <path d="M1 1L31 19" />}
      </svg>
    </div>
  )
}
function SideTag({ side, name }: { side: Side; name: string }) {
  return <span className={'army-tag ' + side}>{name}</span>
}
// 重新接敌时，上一轮气泡可能还停在通知位置。冲突时单独留一行，通知无需等待气泡更新。
function placeSighting(node: HTMLDivElement | null) {
  const frame = node?.parentElement
  if (!node || !frame) return
  const pins = frame.querySelectorAll('.combat-pin')
  if (!pins.length) return
  const box = node.getBoundingClientRect()
  const overlap = Array.from(pins).some(pin => {
    const r = pin.getBoundingClientRect()
    return r.left < box.right && r.right > box.left && r.top < box.bottom && r.bottom > box.top
  })
  if (!overlap) return
  node.style.top = 'auto'
  node.style.bottom = '100%'
  frame.style.marginTop = box.height + 'px'
  const size = new ResizeObserver(() => {
    frame.style.marginTop = node.getBoundingClientRect().height + 'px'
  })
  size.observe(node)
  return () => {
    size.disconnect()
    frame.style.marginTop = ''
  }
}


export default function Battle(props: Props) {
  const { id, room: { code, players, state } } = props
  const { side, nation } = players.find(player => player.id === id)!
  const commandNation = state.theater === 'east' ? nation : undefined
  const room = useMemo(() => commandNation ? { ...props.room, state: { ...state, commandNation } } : props.room,
    [props.room, state, commandNation])
  // 正常换图会卸载战场。同席重连保留镜头，换房、换席或换阵营时连同旧定位一起重置。
  const scope = JSON.stringify([code, id, side, commandNation, state.name, state.theater, state.width, state.height])
  return <BattleSession key={scope} {...props} room={room} side={side} />
}

function BattleSession({ room, id, side, send, previewMarch, exit, notify, manual, receipt, signal }: Props & { side: Side }) {
  const { state, speed, players, hostId, solo, code } = room
  const { cells, units, minute, holdSide, holdMinutes, winner } = state
  const isHost = hostId === id
  const weighted = (state.victoryTarget ?? 0) > 0
  const { scoreTarget, timeLimit, holdMinutes: requiredHold } = resolveSettlement(state)
  const deadline = timeLimit ? '余 ' + Math.max(0, timeLimit - minute) + ' 分钟' : '不限时'
  const factions = factionFor(state)
  const ballot = surrenderStatus(room, side, id)
  const voting = receipt?.order.type === 'surrender' && receipt.status === 'awaiting'
  const orders = useOrders(room, side, send, notify, previewMarch)
  const [replay, setReplay] = useState(false)
  const [alert, setAlert] = useState<{ at: number; text: string } | null>(null)
  const frames = useChronicle(room, side)
  const contacts = state.contacts ?? []
  const threats = units.filter((u) => u.side !== side)
  const seen = useRef(false)
  const showReplay = () => setReplay(true)
  useEffect(() => {
    if (!alert) return
    const timer = window.setTimeout(() => setAlert(null), 6500)
    return () => window.clearTimeout(timer)
  }, [alert])
  const [center, setCenter] = useState<{
    at?: number
    seq: number
    overview?: number[]
    overviewArmy?: number
    closeUp?: boolean
  } | null>(() => {
    if (state.theater !== 'east' || winner || minute !== 0) return null
    const front = units.find(u => canCommand(state, side, u) && sectorFor(state, u.at) === 1)
      ?? (state.commandNation ? units.find(u => canCommand(state, side, u)) : undefined)
    return front ? { at: front.at, seq: 1 } : null
  })
  const [reportUnit, setReportUnit] = useState<string | null>(null)
  const [reportCategory, setReportCategory] = useState<ReportCategory>('all')
  const [tab, setTab] = useState<'army' | 'events' | 'goals' | 'intel' | 'hq' | 'combat'>(
    state.name === '桥头反击战' && state.battles?.length ? 'combat' : 'army',
  )
  const lastFire = useRef(-1)
  const layout = useBattleLayout()
  const { panels, change } = layout
  const clean = layout.clean && !winner
  const wide = !panels.sidebar || clean
  function setWide(hidden: boolean) {
    layout.setClean(false)
    change('sidebar', !hidden)
  }
  const [town, setTown] = useState<number | null>(null)
  // 指针点过的按钮保留战场空格键。Tab 导航后交还给原生按钮。
  const pointerButton = useRef<HTMLButtonElement | null>(null)
  useEffect(() => {
    // 空格松开后按钮原生点击会卸载确认键，焦点退回页面时只保护下一次快速按键。
    let released: { button: HTMLButtonElement; time: number } | null = null
    const reset = () => { released = null }
    const release = (e: KeyboardEvent) => {
      if (e.code === 'Space' && e.target instanceof HTMLButtonElement && e.target !== pointerButton.current &&
        e.target.matches('.command-dock .confirm-action')) {
        released = { button: e.target, time: e.timeStamp }
      }
    }
    const pointer = (e: PointerEvent) => {
      reset()
      pointerButton.current = e.target instanceof Element ? e.target.closest('button') : null
    }
    const capture = (e: KeyboardEvent) => {
      if (e.key === 'Tab') pointerButton.current = null
      if (released && !e.repeat) {
        if (e.code === 'Space' && e.target === document.body && !released.button.isConnected &&
          e.timeStamp - released.time < 250) e.preventDefault()
        reset()
      }
      if (e.repeat && e.target instanceof HTMLButtonElement && (e.key === 'Enter' || e.code === 'Space')) {
        e.preventDefault()
      }
    }
    window.addEventListener('pointerdown', pointer, true)
    window.addEventListener('keydown', capture, true)
    window.addEventListener('keyup', release, true)
    window.addEventListener('focusin', reset, true)
    window.addEventListener('blur', reset)
    return () => {
      window.removeEventListener('pointerdown', pointer, true)
      window.removeEventListener('keydown', capture, true)
      window.removeEventListener('keyup', release, true)
      window.removeEventListener('focusin', reset, true)
      window.removeEventListener('blur', reset)
    }
  }, [])
  const lastSpeed = useRef(1)
  useEffect(() => {
    if (speed > 0) lastSpeed.current = speed
  }, [speed])
  const expanded = wide && !winner
  const [sector, setSector] = useState(0)
  const [kindFilter, setKindFilter] = useState('')
  const [condition, setCondition] = useState(conditions[0])
  // 未指定排序与主动选择默认顺序分开记录。补员页内的改动仅在本次筛选生效。
  const [listRank, setListRank] = useState<string | null>(null)
  const [refillRank, setRefillRank] = useState<string | null>(null)
  const refill = condition === '可补员'
  const rank = refill ? refillRank ?? listRank ?? '兵力最低' : listRank ?? rankings[0]
  const setRank = refill ? setRefillRank : setListRank
  const filtered = !!kindFilter || condition !== conditions[0]
  function resetList() {
    setKindFilter('')
    setCondition(conditions[0])
    setListRank(null)
    setRefillRank(null)
  }
  const sectorOf = (at: number) => 1 + sectorFor(state, at)
  const army = units.filter(u => canCommand(state, side, u))
  // 按全体己方部队判断重名，筛选、移动和改隶都不改变显示的部队编号。
  const nameCounts = new Map<string, number>()
  for (const u of army) nameCounts.set(u.name, (nameCounts.get(u.name) ?? 0) + 1)
  const [reinforcements, setReinforcements] = useState<Arrivals | null>(null)
  useEffect(() => {
    setReinforcements(null)
  }, [code, side])
  useEffect(() => {
    setReinforcements(last => arrivals(last, units.filter(u => canCommand(state, side, u)), side, minute))
  }, [code, units, side, minute])
  const waiting = (reinforcements?.pending ?? []).filter(id => army.some(u => u.id === id))
  const arrival = army.find(u => u.id === waiting[0])
  const large = state.width >= 40
  const [modal, setModal] = useState<'room' | 'exit' | 'surrender' | 'strategy' | 'layout' | 'rules' | null>(null)
  const [review, setReview] = useState(false)
  const sel = orders.sel
  const selected = sel?.id ?? null
  const board = situation(state)
  const goals = board.cities
  const blue = goals.filter((c) => c.owner === 'blue').length
  const red = goals.filter((c) => c.owner === 'red').length
  // 按战场快照核对过半与剩余整分钟，暂停不走表，易手立即撤下。
  const enemy = opposing(side)
  const holdRemaining = requiredHold - holdMinutes
  const holdWarning = !winner && holdSide === enemy && (enemy === 'red' ? red : blue) * 2 > goals.length &&
    holdRemaining > 0 && holdRemaining <= Math.floor(requiredHold / 10)
    ? '敌方再守过半据点 ' + holdRemaining + ' 战场分钟达标'
    : ''
  const holdNotice = holdWarning && (
    <strong className="hold-warning" title={factions[enemy] + '已连续控制 ' + holdMinutes + ' / ' + requiredHold + ' 分钟'}>
      {holdWarning}
    </strong>
  )
  const events = [...(state.events ?? [])].reverse()
  const reportSubject = orders.own && tab === 'events' ? sel : undefined
  const subjectKey = reportSubject ? JSON.stringify([room.code, id, side, reportSubject.id]) : null
  const scoped = !!reportSubject && reportUnit === subjectKey
  useEffect(() => {
    if (!scoped && reportUnit !== null) setReportUnit(null)
  }, [scoped, reportUnit])
  // 只在全部战报中合并同方军令，保留战斗筛选与原始回放采样。相同分钟内军令按新到旧排列。
  const visibleReports: typeof events = scoped ? unitReports(events, reportSubject.id)
    : tab === 'events' && reportCategory !== 'all'
      ? events.filter(event => event.category === reportCategory)
      : tab === 'events' && state.commandReports?.length
        ? [...state.commandReports.slice().reverse(), ...events].sort((a, b) => b.minute - a.minute)
        : events
  const latestAt = events[0]?.at
  // 新战报插到列表开头时，已展开的实算仍跟随原记录。
  const reportCounts = new Map<string, number>()
  const reportKeys = tab === 'events' ? [...visibleReports].reverse().map(event => {
    const key = JSON.stringify([event.minute, event.at, event.from, event.category, event.text, event.calc, event.unitId])
    const count = reportCounts.get(key) ?? 0
    reportCounts.set(key, count + 1)
    return key + count
  }).reverse() : []
  const focus = (at: number, overview?: number[], overviewArmy?: number) =>
    setCenter((c) => ({ at, overview, overviewArmy, seq: (c?.seq ?? 0) + 1 }))
  const f = useFormation(room, side, orders, send, receipt, focus, notify, button => pointerButton.current === button)
  const hq = useMission(state, f, tab === 'hq', focus, notify)
  const inAction = !!(orders.mode || f.drawing || f.box || hq.draft)
  const dockVisible = panels.orders || inAction
  // 本席第一次选中己方单兵或编组后，取消选择也不再重复开局引导。
  const [pickedTroops, setPickedTroops] = useState(false)
  const hasTroops = f.ids.length > 0
  useEffect(() => {
    if (hasTroops) setPickedTroops(true)
  }, [hasTroops])
  const distressed = army.filter(u => u.cutOff || u.routed)
  const danger = distressed.length
  function inspectDistress() {
    const next = distressed.findIndex(u => u.id === selected) + 1
    const unit = distressed[next % danger]
    f.selectSingle(unit)
    closeUp(unit.at)
  }
  const rally = useRally(state, side, receipt, !!(hq.draft || f.drawing || f.box), send, notify, orders.reset)
  const picking = !!rally.draft && !winner
  const ping = useTeamPing(signal, !!(winner || inAction || picking || modal || replay), focus)
  const townThreat = useTownThreat(state, side, !!(alert || inAction || picking || ping.active || modal || replay))
  const mapPicking = picking || ping.active
  const firstMove = layout.openingTips && minute === 0 && !pickedTroops && !sel && !inAction &&
    !mapPicking && !winner && army.length > 0 && goals.some(goal => goal.owner !== side)
  const marchPath = mapPicking || replay || winner ? undefined : orders.march?.path
  const strategyBlocked = !!(hq.draft || f.drawing || mapPicking)
  const recruit = (at: number, kind: Kind = 'infantry') =>
    send({ type: 'tactic', unitId: 'town', action: kind === 'infantry' ? 'recruit' : `recruit-${kind}`, target: at })
  const townOwner = town === null ? undefined : cells[town].owner
  useEffect(() => {
    if (townOwner !== side || winner || f.engaged || f.box || hq.draft || (sel && sel.at !== town && !orders.mode)) {
      setTown(null)
    }
  }, [townOwner, side, winner, f.engaged, f.box, hq.draft, sel?.at, town, orders.mode])
  const openStrategy = () => setModal('strategy')
  const showResult = !!winner && !review
  const submitVote = (action: 'vote' | 'withdraw') => {
    if (winner || voting) return
    if (action === 'vote' && (ballot.voted || !ballot.hasOpponent)) return
    if (action === 'withdraw' && !ballot.voted) return
    setModal(null)
    send({ type: 'surrender', action })
  }
  useEffect(() => {
    if (winner) {
      setModal(null)
      layout.setClean(false)
    }
  }, [winner])
  useEffect(() => {
    if (winner && (tab === 'hq' || tab === 'combat')) setTab('events')
  }, [winner, tab])
  const blockers = marchBlockers(state, side)
  const blockedUnits = [...blockers.keys()].filter(u => canCommand(state, side, u))
  const blockInspection = inAction || mapPicking || !!modal || receipt?.status === 'awaiting'
  function inspectBlocked() {
    if (blockInspection || !blockedUnits.length) return
    const next = blockedUnits.findIndex(u => u.id === selected) + 1
    const unit = blockedUnits[next % blockedUnits.length]
    f.selectSingle(unit)
    closeUp(unit.at)
    const firing = state.battles?.some(b => b.unitId === unit.id)
    const waiting = blockers.get(unit) === 'friendly' && unit.progress === 1
    const hint = waiting ? '友军占满，等待落脚，目标仍保留' : '本段落脚格被占'
    notify(hint + (firing ? ' · 本部主动开火时暂停行军' : waiting ? '' : ' · 仍可能继续接近'))
  }
  const closeUp = (at?: number) => setCenter((c) => ({ at, closeUp: true, seq: (c?.seq ?? 0) + 1 }))
  function nextFight() {
    setWide(false)
    const list = sectorsOfFire(state, side)
    setTab('combat')
    if (!list.length) {
      notify('当前没有目视射击目标')
      return
    }
    const next = list[(list.findIndex(([at]) => at === lastFire.current) + 1) % list.length]
    lastFire.current = next[0]
    closeUp(next[0])
  }
  function nextIdle() {
    const idle = army.filter(
      (u) => independentIdle(u, !!f.owner(u.id)),
    )
    const unit = idle[(idle.findIndex((u) => u.id === selected) + 1) % idle.length]
    if (!unit) {
      notify('没有独立待命部队')
      return
    }
    setSector(0)
    resetList()
    choose(unit)
    focus(unit.at)
  }
  function showDesk() {
    if (winner) return
    if (wide) {
      setWide(false)
      if (tab === 'hq') return
    }
    if (tab === 'hq') {
      setTab('army')
      return
    }
    setTab('hq')
    if (f.active) f.selectArmy(f.active)
    else if (!f.ids.length && f.armies.length)
      f.selectArmy(f.armies.find((a) => a.id === 2) ?? f.armies[0], true)
  }
  const sectorUnits = army.filter((u) => !sector || sectorOf(u.at) === sector)
  const visibleArmy = unitList(sectorUnits, kindFilter, condition, rank, f.owner, state, side)
  const readyTroops = visibleArmy.filter(u => independentIdle(u, !!f.owner(u.id)))
  const choose = (unit: Unit) => {
    f.selectSingle(unit)
    setTab('army')
  }
  const lastReceipt = useRef(0)
  const lastBattle = useRef({ minute, blue, red, winner })
  useEffect(() => {
    if (receipt?.status === 'accepted' && lastReceipt.current !== receipt.requestId) {
      lastReceipt.current = receipt.requestId
      if (receipt.order.type === 'surrender') {
        if (receipt.order.action === 'withdraw') notify('已撤回投降票')
      } else playCue('order')
    }
  }, [receipt])
  // 在地图提交下一帧气泡前挂载敌情条，排布时直接避开本次通知。
  useLayoutEffect(() => {
    const before = lastBattle.current
    if (winner && !before.winner) playCue(winner === side ? 'victory' : 'defeat')
    else if (!winner) {
      if (!threats.length) seen.current = false
      if (alert && !threats.some((t) => t.at === alert.at)) setAlert(null)
      if (!seen.current && threats.length) {
        const first = threats[0]
        seen.current = true
        setAlert({
          at: first.at,
          text:
            '发现敌军' + kinds[first.kind] + ' · ' + (cells[first.at].name || coords(first.at, state.width)),
        })
        playCue('contact')
      } else if (blue !== before.blue || red !== before.red) playCue('capture')
      else if (events.some((e) => e.minute > before.minute && /炮击|开火|遭受火力/.test(e.text))) playCue('gun')
    }
    lastBattle.current = { minute, blue, red, winner }
  }, [state])
  const concentrateAt = (at: number) => {
    if (!f.active || !f.landRules) {
      notify('请先选择集团军，再指定集火目标')
      return
    }
    const { revision, fireAt } = f.focusToken
    if (revision === null || revision !== undefined && (!Number.isSafeInteger(revision) || revision < 1)) return f.staleFocus()
    const guard = revision === undefined ? {} : { expectedFocusRevision: revision }
    if (fireAt === at) f.issue('clear-focus', guard)
    else f.issue('focus-fire', { line: [at], ...guard })
    setWide(false)
    setTab('combat')
  }
  const onCell = (at: number, right: boolean, append = false, concentrate = false) => {
    if (ping.active) return ping.pick(at, right)
    if (picking) {
      rally.pick(at, right)
      return
    }
    setTown(null)
    if (hq.handleCell(at, right)) return
    if (right && concentrate && !winner && !f.drawing && !f.box) {
      concentrateAt(at)
      return
    }
    if (f.handleCell(at, right, append)) return
    const cell = cells[at]
    if (!right && !winner && !orders.mode && !f.box && cell.objective && cell.terrain === 'town' && cell.owner === side) {
      layout.setClean(false)
      setTown(at)
    } else if (
      !right &&
      !orders.own &&
      cells[at].objective &&
      cells[at].terrain === 'town' &&
      !units.some((u) => u.at === at)
    ) {
      setWide(false)
      setTab('goals')
    }
    orders.onCell(at, right, append)
  }
  const changeSpeed = (v: number) => {
    if (isHost && !winner) {
      send({ type: 'speed', speed: v })
      playCue(v ? 'start' : 'pause')
    }
  }
  useEffect(() => {
    const handle = (e: KeyboardEvent) => {
      if (e.repeat && e.key === 'Enter' && orders.mode === 'barrage') {
        e.preventDefault()
        return
      }
      if (
        e.repeat ||
        e.metaKey ||
        e.altKey ||
        replay ||
        e.isComposing ||
        (e.target instanceof HTMLElement &&
          (e.target.isContentEditable || e.target.closest('input,textarea,select')))
      )
        return
      // 总图打开后由图内的按键监听关闭，战场只负责进入总图。
      if (modal || document.querySelector('dialog[open]')) return
      if (mapPicking) {
        if (e.key === 'Escape') {
          e.preventDefault()
          if (ping.active) ping.cancel()
          else rally.cancel()
        }
        return
      }
      if (e.code === 'Space' && e.target instanceof HTMLButtonElement && e.target !== pointerButton.current) return
      if (e.key === 'Escape') setTown(null)
      if (board.cities.length && !e.ctrlKey && !e.altKey && !e.metaKey && e.key.toLowerCase() === 'm') {
        if (!showResult && !strategyBlocked) {
          e.preventDefault()
          openStrategy()
        }
        return
      }
      if (e.key.toLowerCase() === 'i' && !e.ctrlKey && !e.shiftKey && !winner) {
        e.preventDefault()
        layout.setClean(!clean)
        return
      }
      if (e.key === 'F8' && !e.ctrlKey && !winner) {
        e.preventDefault()
        if (hq.draft) notify('先下达或取消预案，再收起侧栏')
        else setWide(!wide)
        return
      }
      if (!e.ctrlKey && e.key.toLowerCase() === 'h' && !winner) {
        e.preventDefault()
        showDesk()
        return
      }
      if (!e.ctrlKey && !winner && !f.drawing && !f.box && !hq.draft) {
        const k = e.key.toLowerCase()
        if (k === 'x') {
          e.preventDefault()
          closeUp(sel?.at ?? f.group.find((u) => u.fighting)?.at ?? f.group[Math.floor(f.group.length / 2)]?.at)
          return
        }
        if (k === 'z' && f.landRules) {
          e.preventDefault()
          nextFight()
          return
        }
        if (k === 'e') {
          e.preventDefault()
          nextIdle()
          return
        }
      }
      if (hq.draft && (e.key === 'Escape' || (e.ctrlKey && e.key.toLowerCase() === 'z'))) {
        e.preventDefault()
        hq.cancel()
        return
      }
      if (hq.draft && e.shiftKey && e.key === 'Enter') {
        e.preventDefault()
        notify('请先下达或取消地图上的预案')
        return
      }
      if (
        e.ctrlKey &&
        !e.shiftKey &&
        e.key.toLowerCase() === 'z' &&
        !f.engaged &&
        orders.own &&
        sel?.waypoints?.length
      ) {
        e.preventDefault()
        orders.command('undo-waypoint')
        return
      }
      if (f.hotkey(e)) {
        e.preventDefault()
        return
      }
      if (e.ctrlKey || (e.key === 'Enter' && e.target instanceof HTMLButtonElement)) return
      if (!f.engaged) orders.key(e.key.toLowerCase())
      if (e.code === 'Space' && !e.defaultPrevented && isHost && !winner) {
        e.preventDefault()
        changeSpeed(speed ? 0 : lastSpeed.current)
      }
    }
    window.addEventListener('keydown', handle)
    return () => window.removeEventListener('keydown', handle)
  })
  const invite = new URL(gameUrl)
  invite.searchParams.set('room', code)
  if (state.theater === 'east') invite.searchParams.set('theater', 'east')
  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value)
      notify('已复制到剪贴板')
    } catch {
      notify('无法访问剪贴板，请手动复制房间码')
    }
  }
  const online = players.filter((p) => p.online).length
  const close = () => setModal(null)
  if (replay && winner) return <Replay frames={frames} side={side} close={() => setReplay(false)} />
  return (
    <main data-clean={clean} data-chart={panels.chart} data-tools={panels.tools} data-score={panels.score || !!winner} className={weighted ? 'battle weighted-battle' : 'battle'}>
      <header className="command-bar">
        <Brand />
        <div className="operation">
          <strong>{state.name}</strong>
          <small>
            {solo ? '单人推演' : '多人联机'} · {factions[side]}
          </small>
        </div>
        <div className="time-panel">
          <button type="button" className="clock rules-clock" disabled={!!winner}
            aria-label="本局胜利规则" aria-haspopup="dialog" title="查看本局胜利规则与剩余时间"
            onKeyDown={e => { if (e.key === ' ' || e.key === 'Enter') e.stopPropagation() }}
            onClick={() => setModal('rules')}>
            <small>{day(minute, state.theater)}</small>
            <b>{clock(minute)}</b>
            {!winner && <span>胜利规则</span>}
          </button>
          <div className="speed" title={isHost ? '空格键暂停或继续' : '仅房主可控制时间'}>
            {[0, 1, 2, 4, 8].map((v) => (
              <button
                key={v}
                aria-label={v === 0 ? '暂停' : v === 1 ? '开始推进' : v + '倍速'}
                title={isHost && !winner && v === 1 ? '以 1 倍速推进' : undefined}
                disabled={!isHost || !!winner}
                aria-pressed={speed === v}
                onClick={() => changeSpeed(v)}
              >
                {v < 2 ? (
                  v === 0 ? (
                    <Pause size={15} fill="currentColor" />
                  ) : (
                    <Play size={15} fill="currentColor" />
                  )
                ) : (
                  v + '×'
                )}
              </button>
            ))}
            <SpeedInput speed={speed} disabled={!isHost || !!winner} onChange={changeSpeed} />
          </div>
        </div>
        <div className="commands">
          <WindowControl />
          {!winner && <>
            <button className="chart-toggle" aria-keyshortcuts="I" aria-pressed={clean}
              title="临时收起面板，再按 I 恢复原布局" onClick={() => layout.setClean(!clean)}>
              {clean ? '恢复布局' : '净地图'}<kbd>I</kbd>
            </button>
            <button className="layout-trigger" aria-haspopup="dialog" onClick={() => setModal('layout')}>布局</button>
          </>}
          <Casualties state={state} side={side} />
          {!winner && (
            <button
              className="icon-btn wide-map-toggle"
              aria-label={expanded ? '展开战场侧栏' : '收起战场侧栏'}
              title="展开或收起战场侧栏 · F8"
              aria-expanded={!expanded}
              disabled={!!hq.draft}
              onClick={() => setWide(!wide)}
            >
              {expanded ? <PanelRightOpen size={18} /> : <PanelRightClose size={18} />}
            </button>
          )}
          <SoundSwitch />
          {!solo && (
            <button className="join-code" onClick={() => setModal('room')}>
              <Users size={17} />
              <span>{code}</span>
              <small>{online}/8</small>
            </button>
          )}
          <button className="icon-btn" onClick={manual} aria-label="指挥手册" title="指挥手册">
            <BookOpen size={19} />
          </button>
          <button className="icon-btn" onClick={() => setModal('exit')} aria-label="离开战场" title="离开战场">
            <LogOut size={19} />
          </button>
        </div>
      </header>
      {!winner && !solo && ballot.votes > 0 && (
        <VoteBanner ballot={ballot} pending={voting} open={() => setModal('surrender')}
          withdraw={() => submitVote('withdraw')} />
      )}
      <CombatReading key={JSON.stringify([code, id, side])}>
      <div className={'war-table' + (expanded ? ' wide-map' : '') + (picking ? ' rally-picking' : '') + (ping.active ? ' team-picking' : '')}>
        <div className="command-field">
          <div
            className={
              'map-frame' + (f.drawing || f.box ? ' issuing-line' : '') + (hq.draft ? ' mission-preview' : '')
            }
          >
            <Board key={code}
              map={state}
              landRules={f.landRules}
              side={side}
              selectedId={mapPicking ? null : selected}
              onCell={onCell}
              center={center}
              aimMode={mapPicking ? 'move' : orders.mode}
              plannedAt={mapPicking ? null : orders.crossing ? orders.exit?.at ?? null : orders.target}
              marchPath={marchPath}
              field={winner || mapPicking ? undefined : { ...f.field, proposal: hq.draft }}
            />
            {!clean && expanded && weighted && (
              <div className="wide-victory">
                <button className="wide-score" aria-label="展开胜利点战况" onClick={() => setWide(false)}>
                  <PanelRightOpen size={15} />
                  <b>{board.score.blue}</b>
                  <span>{scoreTarget ? '目标 ' + scoreTarget : '控制分'}</span>
                  <b>{board.score.red}</b>
                  <span>{deadline}</span>
                </button>
                <StrategyButton open={openStrategy} blocked={strategyBlocked} />
              </div>
            )}
            {!clean && expanded && !weighted && (
              <div className="wide-victory">
              <button
                type="button"
                className="wide-score"
                aria-label={holdWarning ? '展开据点战况，' + holdWarning : '展开据点战况'}
                title="展开战况 · F8"
                onClick={() => setWide(false)}
              >
                <PanelRightOpen size={15} />
                {scoreTarget ? '目标 ' + scoreTarget : '据点'}
                <b>{blue}</b>
                <span>/ {goals.length} /</span>
                <b>{red}</b>
                <span>{deadline}</span>
                {holdNotice || (!!requiredHold && (
                  <small>
                    {holdSide ? factions[holdSide] + ' ' + holdMinutes + '/' : '过半守时 '}{requiredHold} 分钟
                  </small>
                ))}
              </button>
              {!!board.cities.length && <StrategyButton open={openStrategy} blocked={strategyBlocked} />}
              </div>
            )}
            {hq.draft && (
              <div className="mission-caption" role="status">
                <Compass size={15} />
                {hq.draft.append ? '第' + (f.queued + 2) + '阶段' : '预案'} ·{' '}
                {hq.draft.mode === 'attack' ? '主攻' : '固守'} {hq.label(hq.draft.target)}
                <button onClick={hq.cancel} aria-label="取消预案">
                  取消 <kbd>Esc</kbd>
                </button>
              </div>
            )}
            {!winner && <DrawBanner f={f} />}
            {(!speed || winner) && !f.drawing && !f.box && !hq.draft && (
              <button className="pause-tag" disabled={!isHost || !!winner} onClick={() => changeSpeed(lastSpeed.current)}>
                {winner ? (
                  '战役结束'
                ) : isHost ? (
                  <>
                    已暂停 · 恢复{lastSpeed.current}×
                  </>
                ) : (
                  '已暂停 · 等待房主推进'
                )}
              </button>
            )}
            {townThreat && (
              <div key={'town-' + townThreat.key} ref={placeSighting} className="sighting" role="status">
                <button onClick={() => {
                  setTown(null)
                  focus(townThreat.at)
                  townThreat.next()
                }} title="定位空防城镇，多城逐一查看">
                  <TriangleAlert size={16} />
                  空城邻敌{townThreat.count > 1 ? ' ×' + townThreat.count : ''} · {cells[townThreat.at].name || coords(townThreat.at, state.width)}
                  <ChevronRight size={13} />
                </button>
                <button aria-label="关闭空城邻敌提醒" onClick={townThreat.close}>
                  <X size={14} />
                </button>
              </div>
            )}
            {alert && !winner && !f.drawing && !f.box && !hq.draft && (
              <div ref={placeSighting} className="sighting">
                <button
                  onClick={() => {
                    focus(alert.at)
                    setWide(false)
                    setTab('intel')
                    setAlert(null)
                  }}
                >
                  <Crosshair size={16} />
                  {alert.text} <ChevronRight size={13} />
                </button>
                <button aria-label="关闭敌情通知" onClick={() => setAlert(null)}>
                  <X size={14} />
                </button>
              </div>
            )}
          </div>
          {ping.bar}
          {picking && <RallyBar rally={rally} />}
          {!winner && (clean || (!dockVisible && (sel || f.engaged)) || (danger > 0 && expanded)) && (
            <button className="field-summary" onClick={() => {
              if (clean) layout.setClean(false)
              else if (!dockVisible && (sel || f.engaged)) change('orders', true)
              else setWide(false)
            }}>
              {danger > 0 && <strong>断供或溃退 {danger}</strong>}
              <span>{hq.draft ? '预案待确认' : f.drawing ? '画线中' : f.box ? '框选中' :
                orders.mode ? '选择命令目标' : f.engaged ? '已选 ' + f.ids.length + ' 支' :
                sel ? (orders.own ? sel.name + ' · ' + status(sel, minute, speed) : '目视敌军') : deadline}</span>
              {receipt && receipt.status !== 'accepted' && <span>{receipt.message}</span>}
              <b>{clean ? '恢复布局' : !dockVisible && (sel || f.engaged) ? '展开命令' : '展开战况'}</b>
            </button>
          )}
          {!winner && town !== null && townOwner === side && (
            <TownRecruitment state={state} side={side} at={town} recruit={recruit} receipt={receipt} rally={rally}
              close={() => setTown(null)} />
          )}
          {!winner && panels.armies && <FormationBar f={f} sector={sector} />}
          {(winner || (dockVisible && (f.engaged || sel || panels.tips || firstMove))) && (!winner && f.engaged ? (
            <FormationDock f={f} state={state} planning={!!hq.draft}
              detailsOpen={panels.details} onDetailsOpenChange={(open: boolean) => change('details', open)} />
          ) : (
            <CommandStrip
              firstMove={firstMove}
              compactTip={!panels.tips}
              orders={orders}
              room={room}
              side={side}
              receipt={receipt}
              focus={focus}
              isHost={isHost}
              fold={!inAction ? () => change('orders', false) : undefined}
              showReplay={showReplay}
            />
          ))}
        </div>
        <aside className="dispatch" inert={ping.active}>
          {weighted ? (
            !expanded && <VictoryPanel state={state} board={board} side={side} open={openStrategy} blocked={strategyBlocked} />
          ) : state.settlement ? (
            <section className="victory vp-panel" aria-label="据点战况">
              {!expanded && !!board.cities.length && <div className="vp-heading"><h2>据点</h2><StrategyButton open={openStrategy} blocked={strategyBlocked} /></div>}
              <VictoryScore state={state} board={board} side={side} holdNotice={!expanded && holdNotice} />
            </section>
          ) : (
            <section className="victory">
              {!expanded && !!board.cities.length && <StrategyButton open={openStrategy} blocked={strategyBlocked} />}
              <div className="score">
                <SideTag side="blue" name={factions.blue} />
                <b>{blue}</b>
                <span>{goals.length} 处据点</span>
                <b>{red}</b>
                <SideTag side="red" name={factions.red} />
              </div>
              <div className="gauge">
                <i style={{ width: (100 * blue) / goals.length + '%' }} />
                <i style={{ width: (100 * red) / goals.length + '%' }} />
              </div>
              <div className="hold">
                {(!expanded && holdNotice) || (holdSide
                  ? factions[holdSide] + '已连续控制 ' + holdMinutes + ' / ' + requiredHold + ' 分钟'
                  : '连续控制 ' + (Math.floor(goals.length / 2) + 1) + ' 处据点 ' + requiredHold + ' 分钟即可获胜')}
                <div className="vp-settlement">整局不限时 · 全歼取胜</div>
              </div>
            </section>
          )}
          <div className="watch">
            {state.funds?.[side] !== undefined && (
              <span className="battle-funds" title="每控制一处城镇据点，每战场小时增加 5 军费">
                <Coins size={14} />军费 {state.funds[side]}
              </span>
            )}
            <span>
              <Binoculars size={14} />
              当前目视 {threats.length} 支
            </span>
            {blockedUnits.length > 0 && (
              <button type="button" className="blocked-march" disabled={blockInspection}
                title={blockInspection ? '请先完成当前操作' : '轮流定位当前路段落脚格被占的部队，友军占满且进度已满时等待落脚。主动开火时暂停行军。'}
                onClick={inspectBlocked}>前路占用 {blockedUnits.length}</button>
            )}
            {!winner && danger > 0 ? (
              <button className="distress-link" disabled={inAction} onClick={inspectDistress}
                title="依次定位断供或溃退部队">断供或溃退 {danger}</button>
            ) : <span>旧情报 {contacts.length} 条</span>}
          </div>
          <div className="tabs">
            {!winner && (
              <button
                className="hq-toggle"
                aria-label="将军模式"
                title="将军模式 · H"
                aria-pressed={tab === 'hq'}
                onClick={showDesk}
              >
                <Compass />
                指挥
              </button>
            )}
            <button aria-pressed={tab === 'army'} onClick={() => setTab('army')}>
              <List />
              部队
            </button>
            <button aria-pressed={tab === 'goals'} onClick={() => setTab('goals')}>
              <Flag />
              据点
            </button>
            {!winner && f.landRules && (
              <button
                className="fire-toggle"
                aria-label="交战详情"
                title="查看各处火力与正面，按 Z 轮看"
                aria-pressed={tab === 'combat'}
                onClick={() => setTab('combat')}
              >
                <Swords />
                交战
              </button>
            )}
            <button aria-pressed={tab === 'intel'} onClick={() => setTab('intel')}>
              <Binoculars />
              敌情
            </button>
            <button aria-pressed={tab === 'events'} onClick={() => setTab('events')}>
              <ScrollText />
              战报
            </button>
          </div>
          {large && tab === 'army' && (
            <div className="sector-picker" role="group" aria-label="战线分区">
              {['全军', ...sectorsFor(state)].map((label, i) => {
                const group = i ? army.filter((u) => sectorOf(u.at) === i) : army
                return (
                  <button
                    key={label}
                    aria-pressed={sector === i}
                    onClick={() => {
                      setSector(i)
                      if (i && group.length) {
                        const front = group.find((u) => u.fighting) ?? group[0]
                        focus(front.at)
                      }
                    }}
                  >
                    {label} <b>{group.length}</b>
                  </button>
                )
              })}
            </div>
          )}
          {tab === 'army' && (
            <div className="unit-filters">
              <select aria-label="筛选兵种" value={kindFilter} onChange={e => setKindFilter(e.target.value)}>
                <option value="">全兵种</option>
                {Object.entries(kinds).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </select>
              <select aria-label="筛选部队状态" value={condition} onChange={e => {
                setRefillRank(null)
                setCondition(e.target.value)
              }}>
                {conditions.map(label => <option key={label}>{label}</option>)}
              </select>
              <select aria-label="部队排序" value={rank} onChange={e => setRank(e.target.value)}>
                {rankings.map(label => <option key={label} value={label}>
                  {condition === '近期停军' && label === rankings[0] ? '停军时间倒序' : label}
                </option>)}
              </select>
              <button onClick={resetList} disabled={!filtered && listRank === null} title="重置兵种、状态与排序">重置</button>
            </div>
          )}
          {!winner && tab === 'army' && visibleArmy.length > (filtered ? 0 : 1) && (
            <div className="formation-bulk">
              <button onClick={() => f.select(visibleArmy.map((u) => u.id))}>
                <List size={14} />
                {filtered ? '选中结果' : sector ? '选中本区' : '全选部队'} · {visibleArmy.length}
              </button>
              <button
                disabled={!visibleArmy.some((u) => !f.owner(u.id))}
                onClick={() => f.select(visibleArmy.filter((u) => !f.owner(u.id)).map((u) => u.id))}
              >
                选未编组
              </button>
              {readyTroops.length > 0 && <button title="只选列表中未编组、未接令的待命部队"
                onClick={() => f.select(readyTroops.map(u => u.id))}>
                选待命 {readyTroops.length}
              </button>}
            </div>
          )}
          {reportSubject && <button type="button" className="report-unit" aria-pressed={scoped}
            onClick={() => setReportUnit(scoped ? null : subjectKey)}>
            <span>{reportSubject.name}</span><b>{scoped ? '清除本部筛选' : '本部交战'}</b>
          </button>}
          {tab === 'events' && <ReportFilter value={scoped ? 'combat' : reportCategory}
            onChange={category => { setReportUnit(null); setReportCategory(category) }} />}
          <div className="scroll-area" key={tab === 'army' ? tab + sector + kindFilter + condition + rank : tab === 'events' ? tab + (scoped ? ':' + reportUnit : reportCategory) : tab}>
            {tab === 'army' && !visibleArmy.length && (
              <p className="unit-empty">{sectorUnits.length ? '没有符合条件的部队，可重置筛选。' : sector ? '本区暂无部队。' : '暂无部队。'}</p>
            )}
            {tab === 'hq' && (
              <CommandDesk hq={hq} f={f} state={state} focus={focus} exit={() => setTab('army')} />
            )}
            {tab === 'combat' && (
              <Engagements
                key={JSON.stringify([room.code, id, side])}
                selectedUnit={orders.own ? sel : undefined}
                s={state}
                side={side}
                locate={closeUp}
                army={!winner && !f.drawing && !f.box ? f.active : undefined}
                busy={f.busy}
                concentrate={concentrateAt}
                focusToken={f.focusToken}
                staleFocus={f.staleFocus}
                inspect={(u) => {
                  f.selectSingle(u)
                  closeUp(u.at)
                }}
              />
            )}
            {tab === 'army' &&
              visibleArmy.map((u) => (
                <button
                  key={u.id}
                  className="unit-row"
                  style={condition === '低补给' ? { gap: 5 } : undefined}
                  aria-pressed={u.id === sel?.id || f.ids.includes(u.id)}
                  onClick={(event) => {
                    if (!winner && (event.shiftKey || event.ctrlKey || f.box)) {
                      f.select([u.id], true)
                      return
                    }
                    choose(u)
                    focus(u.at)
                  }}
                >
                  <Mark unit={u} />
                  {f.owner(u.id) && <ArmyBadge army={f.owner(u.id)!} />}
                  <div>
                    <strong>{u.name}</strong>
                    {nameCounts.get(u.name)! > 1 && (
                      <small style={{ overflowWrap: 'anywhere', whiteSpace: 'normal' }}>
                        #{u.id} · 现驻 <span style={{ whiteSpace: 'nowrap' }}>{coords(u.at, state.width)}</span>
                      </small>
                    )}
                    <small>
                      {condition === '低补给' && <span style={{ whiteSpace: 'nowrap' }}>补给 {u.supply} · </span>}
                      {kinds[u.kind]} · {status(u, minute, speed)}
                      {condition === '近期停军' && ' · 近60分有停军记录'}
                      {condition !== '低补给' && rank === '补给最低' && ' · 补给 ' + u.supply}
                      {rank === '士气最低' && ' · 士气 ' + u.morale}
                      {u.autoBarrage && !u.autoAim && ' · 自动炮击'}
                      {f.owner(u.id)?.manual?.includes(u.id) && ' · 手动'}
                      {u.cutOff ? ' · 断供' : ''}
                      {!!u.general && ' · 将领'}
                      {(u.xp ?? 0) >= 25 && ' · ' + Math.floor(u.xp! / 25) + '级'}
                    </small>
                  </div>
                  {u.fighting ? (
                    <Crosshair size={15} className="battle-indicator" />
                  ) : u.cutOff ? (
                    <TriangleAlert size={14} />
                  ) : null}
                  <span className={u.hp <= 35 ? 'danger' : ''}>{u.hp}%</span>
                  {condition !== '低补给' && <ChevronRight size={15} />}
                </button>
              ))}
            {tab === 'army' && sector !== 0 && !army.some((u) => sectorOf(u.at) === sector) && (
              <div className="silence">此方向暂无驻军</div>
            )}
            {tab === 'goals' && (
              <TownList
                state={state}
                side={side}
                rally={rally}
                focus={at => { setTown(null); focus(at) }}
                recruit={recruit}
                receipt={receipt}
              />
            )}
            {tab === 'intel' && (
              <>
                {!threats.length && !contacts.length && (
                  <div className="silence">
                    <Binoculars />
                    <h3>尚无敌情</h3>
                    <p>将骑兵推进到高地，再展开侦察。与敌军失去接触后，最后目击地点会保留 60 个战场分钟。</p>
                  </div>
                )}
                {threats.map((u) => (
                  <button
                    key={u.id}
                    className="unit-row"
                    onClick={() => {
                      f.selectSingle(u)
                      focus(u.at)
                    }}
                  >
                    <Mark unit={u} />
                    <div>
                      <strong>{winner ? u.name : '敌军' + kinds[u.kind]}</strong>
                      <small>
                        {coords(u.at, state.width)} ·{' '}
                        {winner ? u.hp + '%' : '兵力约 ' + Math.max(1, u.hp - 24) + '–' + u.hp + '%'}
                      </small>
                    </div>
                    <span>{winner ? '终局' : '目视'}</span>
                    <ChevronRight size={15} />
                  </button>
                ))}
                {contacts.map((c) => (
                  <button key={c.at} className="unit-row expired" onClick={() => focus(c.at)}>
                    <Binoculars size={19} />
                    <div>
                      <strong>疑似{kinds[c.kind]}</strong>
                      <small>
                        {coords(c.at, state.width)} · {clock(c.minute)} 最后目击
                      </small>
                    </div>
                    <span>{minute - c.minute} 分前</span>
                  </button>
                ))}
              </>
            )}
            {tab === 'events' &&
              !visibleReports.length && (
                <p className="unit-empty" role="status">{scoped ? '暂无本部交战记录，未标明部队的旧战报请在全部中查看。' : reportCategory === 'all' ? '暂无战报。' : '该分类暂无战报。'}</p>
              )}
            {tab === 'events' &&
              visibleReports.map((e, i) => (
                <Fragment key={reportKeys[i]}>
                <button
                  className="log"
                  disabled={e.at == null}
                  onClick={() => {
                    if (e.at != null) focus(e.at)
                  }}
                >
                  <ReportStamp minute={e.minute} theater={state.theater} locate={e.at != null} />
                  <p>{e.text}</p>
                </button>
                <ReportCalculation calc={e.calc} />
                </Fragment>
              ))}
          </div>
          {arrival && !winner && (
            <div key={arrival.id} className="arrival-strip" onKeyDown={e => {
              if (e.repeat && e.key === 'Enter') e.preventDefault()
            }}>
              <button disabled={inAction} title={inAction ? '请先完成当前操作' : '选中并定位这支部队'}
                onClick={() => {
                  setSector(0)
                  resetList()
                  choose(arrival)
                  closeUp(arrival.at)
                  setReinforcements(last => last && ({ ...last, pending: last.pending.filter(id => id !== arrival.id) }))
                }}>
                <Crosshair size={14} />增援到达 {waiting.length} · {arrival.name}
              </button>
              <ArrivalJoin rosterRevisions={room.rosterRevisions} arrival={arrival} state={{ ...state, armies: f.armies }} side={side} blocked={inAction || picking} receipt={receipt} send={send} />
              <button aria-label="忽略全部增援提醒" title="忽略全部增援提醒"
                onClick={() => setReinforcements(last => last && ({ ...last, pending: [] }))}>×</button>
            </div>
          )}
          {panels.latest && tab !== 'events' && tab !== 'hq' && tab !== 'combat' && events[0] && (
            <div className="latest-strip">
              <button className="latest" onClick={() => {
                setReportUnit(null)
                setReportCategory('all')
                setTab('events')
              }}>
                <Radio size={17} />
                <span>{events[0].text}</span>
              </button>
              {latestAt != null && (
                <button className="latest-focus" aria-label="定位最新战报" title="在当前地图定位最新战报"
                  onClick={() => focus(latestAt)}>
                  <Crosshair size={16} />
                </button>
              )}
            </div>
          )}
        </aside>
      </div>
      </CombatReading>
      {modal === 'layout' && !winner && (
        <LayoutMenu layout={layout} close={close} locked={!!hq.draft} />
      )}
      {modal === 'strategy' && !showResult && (
        <StrategyMap state={state} side={side} focus={focus} close={close} formation={f} />
      )}
      {modal === 'rules' && !winner && (
        <Modal title="本局胜利规则" close={close}>
          <div className="modal-body match-rules">
            <strong>{day(minute, state.theater)} {clock(minute)} · {speed
              ? speed + ' 倍速推进中' : '已暂停，战场计时停止'}</strong>
            <p>{goalSummary(state)}</p>
            <VictoryScore state={state} board={board} side={side} />
            <p>{solo ? '可在离开战场时主动投降。' : '主动投降需有对手且本方全体保留席位同意。'}</p>
          </div>
        </Modal>
      )}
      {modal === 'room' && !showResult && (
        <Modal title="联机指挥部" close={close}>
          <div className="modal-body">
            <p>将房间码或邀请链接发给朋友。他们可以加入任意一方，共享该阵营的部队指挥权。</p>
            <p>本局规则已锁定。{goalSummary(state)}{!timeLimit && '整局不限时。'}
              主动投降需有对手且本方全体保留席位同意。</p>
            <div className="invite">
              <b>{code}</b>
              <button onClick={() => copy(code)}>
                <Copy size={15} />
                复制房间码
              </button>
            </div>
            {players.map((p) => (
              <div className="player" key={p.id}>
                <i className={'light' + (p.online ? ' on' : '')} />
                <span>
                  {p.name}
                  {p.id === id ? '（你）' : ''} {p.id === hostId ? ' · 房主' : ''}
                </span>
                <SideTag side={p.side} name={factions[p.side]} />
              </div>
            ))}
            <button className="primary" onClick={() => copy(invite.href)}>
              复制邀请链接
            </button>
          </div>
        </Modal>
      )}
      {modal === 'exit' && !showResult && (
        <Modal title="离开战场" close={close}>
          <div className="modal-body">
            <p>
              返回大厅可保留席位，在这台设备继续上局。无人在线的房间保留 7
              天。主动退出会释放席位，最后一人退出时清除存档。
            </p>
            <button className="primary" onClick={() => exit(false)}>
              保留席位并返回大厅
            </button>
            <button className="exit-link" onClick={() => exit(true)}>
              退出并释放席位
            </button>
            {!winner && (
              <div className="vp-exit">
                {ballot.voted ? (
                  <button disabled={voting} onClick={() => submitVote('withdraw')}>撤回投票</button>
                ) : (
                  <button className="vp-resign" disabled={!ballot.hasOpponent || voting}
                    onClick={() => setModal('surrender')}>
                    <Flag size={15} />主动投降
                  </button>
                )}
                <span>{!ballot.hasOpponent ? '请等待敌方指挥官加入' : solo ? '确认后本场推演立即结束'
                  : '本方全体同意后投降 · ' + ballot.votes + ' / ' + ballot.seats + ' 票'}</span>
              </div>
            )}
          </div>
        </Modal>
      )}
      {modal === 'surrender' && !winner && (
        <SurrenderDialog ballot={ballot} name={factions[side]} solo={solo} pending={voting}
          close={close} confirm={() => submitVote('vote')} />
      )}
      {winner && showResult && (
        <Modal title="战役结算" close={() => setReview(true)}>
          <div className="modal-body result">
            <Flag />
            <h2>{winner === 'draw' ? '平局' : factions[winner] + '获胜'}</h2>
            <VictoryScore state={state} board={board} side={side} />
            <Casualties state={state} side={side} result />
            <p>
              {state.surrendered ? factions[state.surrendered] + '主动投降，战役结束。' : events[0]?.text}
              <br />
              战场时间 {day(minute, state.theater)} {clock(minute)}
            </p>
            <button className="primary" onClick={showReplay}>
              <History size={19} />
              战役复盘
            </button>
            <button
              className="exit-link"
              onClick={() => {
                setTab('events')
                setReview(true)
              }}
            >
              查看战报
            </button>
            <button className="exit-link" onClick={() => exit(true)}>
              结束对局并返回大厅
            </button>
          </div>
        </Modal>
      )}
    </main>
  )
}
