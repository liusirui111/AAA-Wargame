import { desktop } from './Desktop'
import {
  currentKey, forgetSeat, keepUnknownSession, parseTicket, readSeats, rememberSeat, roomScope, seatBlock,
  ticketKey, sameTicket, writeSeatNote, type Ticket,
} from './roomTickets'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Room, Scenario, Settlement, Side, ArmyOrder } from './types'

const messages: Record<string, string> = {
  'invalid nation': '国家与当前房间不匹配，请重新查看房间规则并选择国家',
  'preview changed': '路线或落点已变化，请重新预览',
  'preview expired': '预览已过期，请重新预览',
  'invalid preview': '预览失效，请重新预览',
  'invalid batch': '请检查成员和中心格',
  'unit unavailable': '有部队无法执行本批命令，请重新检查',
  'insufficient destinations': '附近可用落点不足，请另选中心格',
  'invalid settlement': '结算设置无效，请检查本局规则',
  'invalid score target': '获胜分数线须超过总分一半和双方开局控制分，且不能超过总分',
  'invalid time limit': '整局时限无效，请输入战场分钟数或选择不限时',
  'invalid hold minutes': '过半连续守时无效，只有普通剧本可设置守时',
  'settlement locked': '房间的结算规则已锁定',
  'insufficient funds': '军费不足，请按当前余额调整补员数量',
  'invalid reinforcement': '补员数量无效，请重新查看当前缺额',
  'reinforcement unavailable': '请在己方城镇据点静止脱战，并等部队结束重整',
  'unit routed': '部队正在溃退，抵达己方城镇并重整后才能下令',
  'already voted': '你已经同意投降，等待同阵营其他指挥官表决',
  'not voted': '表决已清除，当前没有需要撤回的投票',
  'surrender unavailable': '本剧本未启用投降规则',
  'opponent required': '需要先有敌方指挥官加入战局',
  'invalid victory target': '胜利目标须高于总分一半且不超过总分',
  'invalid victory points': '请检查据点分值及胜利点模式',
  'invalid headquarters': '战略中枢必须是己方的城镇据点',
  'invalid headquarters owner': '中枢的起始归属必须和驻军一致',
  'scenario starts with a winner': '开局就满足胜利条件，请调整胜利目标或部署',
  'already organized': '己方已有编制或将领，请直接选择要调整的部队',
  'invalid army': '集团军编号无效',
  'army not found': '集团军已不存在，请重新选择',
  'army slot occupied': '该编号已分配，请重新编组',
  'invalid army members': '部队已减员或转隶，请重新框选',
  'invalid line': '请在可通行的区域连续画线，最长 96 格',
  'plan changed': '集团军计划已变更，请核对当前阶段和后续队列后重新下令',
  'front changed': '防线已变更，请重新打开调整防线后再下令',
  'sector changed': '战区受影响的集团军已变化，请核对后重试',
  'invalid army order': '军令无效，请重新下令',
  'no active plan': '请先绘制作战计划',
  'no queued stage': '当前没有后续阶段',
  'stage queue full': '最多能安排四个阶段，请先撤回末段',
  'focus changed': '集火指令已变化，请重新选择目标',
  'guns changed': '可切换炮兵或自动炮击设置已变化，请重新确认',
  'focus target unavailable': '集火需要本军射程内的目视敌军',
  'plan is paused': '先恢复计划才能进入下一阶段',
  'unit regrouping': '部队正在重整，目前只能撤往相邻空格',
  'unit withdrawing': '部队正在撤离，请在撤离结束后再归队',
  'no queued waypoint': '当前没有后续途经点',
  'no passage exit': '沿该方向无法落脚，请换方向或选择其他空格',
  'select adjacent friendly unit': '请选择相邻友军跨越，或直接点选后方空格',
  'waypoint queue full': '最多追加六站，按 Ctrl + Z 撤回末站',
  'repeated destination': '相邻两站不能相同',
  'use army appointment': '请从所属集团军任命将领',
  'town already recruiting': '该城镇已有征兵计划',
  'town on cooldown': '该城镇的兵源尚未恢复',
  'town level too low': '城镇等级不足，骑兵需 2 级，炮兵需 3 级',
  'recruitment limit reached': '最多同时在两座城镇征兵',
  'unit limit reached': '己方部队数量已达上限',
  'not your town': '只能在己方控制的城镇据点征兵',
  'rally changed': '集结点已变更，请重新选择',
  'training changed': '训练批次已变更，请重新选择当前批次',
  'invalid rally point': '集结点不可通行，请选择陆地或桥梁',
  'unit in combat': '交战中的部队无法调换将领',
  'invalid general': '请选择现有将领',
  'invalid request': '请求格式有误',
  'invalid name': '请填写 1 至 20 字的指挥官名称',
  'invalid side': '阵营无效',
  'invalid scenario': '地图数据不完整',
  'room not found': '找不到这个房间，请核对房间码',
  'room is full': '房间已满',
  'solo room': '单人推演不开放加入',
  'invalid session': '席位已失效，请重新加入',
  'host only': '仅房主可以控制时间',
  'invalid speed': '不支持这个推演速度',
  'game over': '战役已经结束',
  'order rejected': '此命令无法执行',
  'teammate required': '需要至少一名同方队友在线才能发送提醒',
  'too many requests': '请求太频繁，请稍后再试',
  'server busy': '服务器已满，请稍后再试',
  'storage error': '存档失败',
  'session replaced': '该席位已在其他窗口接管',
  'invalid map dimensions or cell count': '地图尺寸或格子数量不符合要求',
  'invalid scenario name': '请检查剧本名',
  'invalid terrain': '地图包含未知地形',
  'invalid cell name': '请检查地名',
  'invalid owner': '请检查归属阵营',
  'invalid objective': '据点设置无效',
  'at least one objective is required': '请至少放置一处据点',
  'invalid unit count': '部队总数需在 2 至 64 支之间',
  'invalid unit': '请检查单位设置',
  'invalid unit position': '部队位置无效',
  'both sides require units': '请为双方部署部队',
  'unreachable units or objectives': '部队或据点不连通，请检查桥梁',
  'unit not found': '部队已不在战场',
  'not your nation': '只能指挥本国部队、将领和城镇',
  'army limit reached': '同阵营剩余军号不够，请先调整编制',
  'not your unit': '只能指挥本阵营部队',
  'invalid target': '无法抵达目标',
  'river crossing requires a bridge': '河面不可通行，请从桥梁过河',
  'occupied by friendly unit': '此处已有友军驻扎',
  'no route': '道路被阻断，请改换路线',
  'tactic already active': '部队正在执行这项任务',
  'wrong unit kind': '这项指令不适用于当前兵种',
  'barrage out of range': '炮击目标应在 2 至 4 格内',
  'barrage changed': '炮击状态已变化，请重新选定目标',
  'use withdrawal': '正在交战，请选择撤离并指定相邻的安全格',
  'invalid withdrawal': '请选择相邻且没有驻军的可通行格',
  'invalid tactic': '战术指令无效',
  'tactic on cooldown': '部队正在整备，请稍候',
  'insufficient supply': '补给不足，先恢复补给线并休整',
}
export type SeatNation = 'germany' | 'austria' | 'russia'
export type Start =
  | { type: 'create'; name: string; side: Side; nation?: SeatNation; solo: boolean; scenario?: Scenario; settlement?: Settlement }
  | { type: 'join'; name: string; side: Side; nation?: SeatNation; code: string }

type PublicRules = {
  nationsEnabled?: boolean
  rules: 5 | 6
  scenarioName: string
  victoryTarget?: number
  hasHeadquarters: boolean
  settlement: Required<Settlement>
}

// 桌面端的普通接口只服务本机推演，联机房间预览与联机连接共用专用转接。
export async function loadPublicSettlement(code: string, signal: AbortSignal): Promise<PublicRules> {
  const url = new URL(desktop ? './online/room-rules' : './api/room-rules', location.href)
  url.searchParams.set('code', code)
  const response = await fetch(url, { signal, cache: 'no-store', credentials: desktop ? 'same-origin' : 'omit' })
  if (!response.ok) throw Error('Room rules unavailable')
  const room: PublicRules = await response.json()
  const rules = room.settlement
  if (
    (room.rules !== 5 && room.rules !== 6) ||
    (room.nationsEnabled !== undefined && typeof room.nationsEnabled !== 'boolean') ||
    typeof room.scenarioName !== 'string' || !room.scenarioName.trim() ||
    typeof room.hasHeadquarters !== 'boolean' ||
    (room.rules === 6) !== ((room.victoryTarget ?? 0) > 0) ||
    !rules || [rules.scoreTarget, rules.timeLimit, rules.holdMinutes].some((n) => !Number.isSafeInteger(n) || n < 0)
  ) throw Error('Invalid room rules')
  return room
}

export type Tactic =
  | 'reinforce'
  | 'waypoint'
  | 'pass-through'
  | 'undo-waypoint'
  | 'dig'
  | 'scout'
  | 'barrage'
  | 'withdraw'
  | 'cancel'
  | 'appoint'
  | 'recruit'
  | 'recruit-cavalry'
  | 'recruit-artillery'
  | 'auto-barrage'
export type ExpectedBarrage = { autoAim: boolean; aim: number; until: number; unitRevision: number }
type RallyCommand = {
  type: 'tactic'
  unitId: 'town'
  target: number
  trainingUntil: number
  expectedReadyAt: number
  expectedRallyAt: number
} & ({ action: 'set-rally'; rallyAt: number } | { action: 'clear-rally'; rallyAt?: never })

export type Command =
  | ArmyOrder
  | { type: 'surrender'; action: 'vote' | 'withdraw' }
  | { type: 'speed'; speed: number }
  | { type: 'order'; unitId: string; target: number }
  | { type: 'tactic'; unitId: string; action: Tactic; target: number }
  | { type: 'tactic'; unitId: string; action: 'retarget-barrage'; target: number; expectedAutoUntil: number }
  | { type: 'tactic'; unitId: string; action: 'cancel-barrage'; target: -1; expectedBarrage: ExpectedBarrage }
  | RallyCommand
type AppliedUnits = Record<string, { before: number; after: number }>
export type SendCommand = (command: Command, applied?: (units: AppliedUnits) => void) => void

// 版本只能沿本席成功回执的前后值接续，不能从可能已含队友新令的战况取值。
export function appliedVersion(version: number | undefined, change: AppliedUnits[string] | undefined) {
  return change && version !== undefined && change.before === version &&
    Number.isSafeInteger(change.after) && change.after > 0 ? change.after : version
}

export type Receipt = {
  preview?: { previewId: number; stops: { unitId: string; at: number }[] }
  order: Exclude<Command, { type: 'speed' }>
  status: 'awaiting' | 'accepted' | 'rejected'
  message: string
  requestId: number
}
export type TeamSignal = { width: number; send: (at: number) => void; notice: { at: number } | null }

function hasTeammate(room: Room, id: string) {
  const me = room.players.find(p => p.id === id)
  return !room.solo && !room.state.winner && me?.online &&
    room.players.some(p => p.online && p.id !== id && p.side === me.side)
}

type MarchResult = { path: number[]; minutes: number } | { error: string }
export type MarchPreview = (unitId: string, from: number, target: number, cells: number,
  receive: (result: MarchResult) => void) => void | (() => void)

export function useRoom(notify: (s: string) => void) {
  const blocked = (ticket: Ticket) => seatBlock(ticket, location.href, desktop, window.frontServerId)
  const socket = useRef<WebSocket | null>(null)
  // 预览独占序号和回调，不进入军令回执或编制版本表。
  const marchSeq = useRef(0)
  const marchPending = useRef<{ seq: number; unitId: string; from: number; target: number; cells: number;
    receive: (result: MarchResult) => void } | null>(null)
  // 连接代次仅供本地界面区分重连，不写入战局和协议。
  const [connectionId, setConnectionId] = useState(0)
  const [room, setRoom] = useState<Room | null>(null)
  const [signal, setSignal] = useState<TeamSignal | null>(null)
  const notice = signal?.notice
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => {
      setSignal(current => current?.notice === notice ? { ...current, notice: null } : current)
    }, 6500)
    return () => window.clearTimeout(timer)
  }, [notice])
  const [id, setId] = useState('')
  const [connection, setConnection] = useState<'idle' | 'connecting' | 'online' | 'lost'>('idle')
  type Seat = ReturnType<typeof readSeats>[number] & { rowKey: number }
  const [seats, setSeats] = useState<Seat[]>([])
  const nextRow = useRef(0)
  const current = useRef<Ticket | null>(null)
  const releasing = useRef<{ requestId: number; timer: number } | null>(null)
  const serial = useRef(0)
  // 连续下令会替换界面的最新回执，每个请求的版本接续仍须独立保留。
  const pendingVersions = useRef(new Map<number, (units: AppliedUnits) => void>())
  const [receipt, setReceipt] = useState<Receipt | null>(null)
  const refresh = () => {
    try {
      // 排序变化保留编辑中的草稿。原键换席时重新挂载，凭证不传入列表。
      const rows = readSeats(localStorage).map(seat => ({ ...seat, rowKey: ++nextRow.current }))
      setSeats(previous => {
        const byKey = new Map(previous.map(seat => [seat.storageKey, seat]))
        return rows.map(row => {
          const old = byKey.get(row.storageKey)
          return old && sameTicket(old.ticket, row.ticket) ? { ...row, rowKey: old.rowKey } : row
        })
      })
    }
    catch { notify('无法读取本机重连信息，请检查存储权限。') }
  }
  const saveNote = (seat: Seat, text: string) => {
    try {
      const saved = writeSeatNote(localStorage, seat, text)
      refresh()
      return saved ? '' : '本机记录已变更，请取消后重新编辑。'
    } catch { return '备注未保存，请检查本机存储空间和权限。' }
  }
  const remember = (t: Ticket, player: string, snapshot?: Room) => {
    try { rememberSeat(localStorage, t, player, snapshot) }
    catch { notify('未能保存战局入口，请检查本机存储空间和权限。') }
  }
  const stop = (forget: boolean) => {
    const ws = socket.current
    pendingVersions.current.clear()
    socket.current = null
    ws?.close()
    if (releasing.current) window.clearTimeout(releasing.current.timer)
    releasing.current = null
    if (forget && current.current) {
      try { forgetSeat(localStorage, current.current) }
      catch { notify('无法移除失效的战局入口，请检查存储权限。') }
    }
    current.current = null
    try { sessionStorage.removeItem(currentKey) }
    catch { notify('无法清除当前标签页的重连信息，请检查存储权限。') }
    refresh()
    setRoom(null)
    setSignal(null)
    setReceipt(null)
    setId('')
    setConnection('idle')
  }
  const connect = (hello: Start | Ticket) => {
    if (socket.current) return
    if (hello.type === 'resume') {
      const reason = blocked(hello)
      if (reason) return notify(reason)
      current.current = hello
    }
    setConnection('connecting')
    setConnectionId(n => n + 1)
    const localGame = hello.type === 'create' ? hello.solo : hello.type === 'resume' && !!hello.localGame
    const scope = roomScope(location.href, desktop, window.frontServerId, localGame)
    const endpoint = new URL(desktop && !localGame ? './online' : './ws', location.href)
    endpoint.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    const ws = new WebSocket(endpoint)
    socket.current = ws
    const timer = window.setTimeout(() => {
      if (socket.current === ws) ws.close()
    }, 12000)
    let joined = false
    let firstStateFor = ''
    let seat = ''
    let teamCode = ''
    let cellCount = 0
    let activeSend: TeamSignal['send'] | null = null
    // 只在当前连接、当前同方席位有效时发送，不使用军令编号和回执。
    const ping = (at: number) => {
      if (socket.current !== ws || releasing.current || ws.readyState !== WebSocket.OPEN ||
          !Number.isSafeInteger(at) || at < 0 || at >= cellCount) return
      ws.send(JSON.stringify({ type: 'ping', at }))
    }
    ws.onopen = () =>
      ws.send(
        JSON.stringify(
          hello.type === 'resume' ? { type: hello.type, code: hello.code, token: hello.token } : hello,
        ),
      )
    ws.onmessage = ({ data }) => {
      if (socket.current !== ws) return
      const packet = JSON.parse(data)
      if (packet.type === 'march-preview') {
        const job = marchPending.current
        if (!job || packet.seq !== job.seq || packet.unitId !== job.unitId || packet.target !== job.target) return
        const { path, minutes, error } = packet
        if (typeof error === 'string') {
          job.receive({ error: messages[error.toLowerCase()] ?? '无法预估路线' })
        } else {
          if (packet.from !== job.from || !Array.isArray(path) || !path.length || path.length > job.cells ||
            path[path.length - 1] !== job.target || !Number.isSafeInteger(minutes) || minutes <= 0 ||
            path.some((at: number) => !Number.isInteger(at) || at < 0 || at >= job.cells || at === job.from)) return
          job.receive({ path, minutes })
        }
        marchPending.current = null
        return
      }
      if (packet.type === 'ack' || packet.type === 'error') {
        const apply = pendingVersions.current.get(packet.requestId)
        pendingVersions.current.delete(packet.requestId)
        if (apply && packet.type === 'ack' && packet.appliedUnits) apply(packet.appliedUnits)
      }
      if (packet.type === 'ping') {
        const at = packet.at
        if (Number.isSafeInteger(at) && at >= 0 && at < cellCount)
          setSignal(current => current && current.send === activeSend ? { ...current, notice: { at } } : current)
        return
      }
      if (packet.type === 'left') {
        if (releasing.current && releasing.current.requestId === packet.requestId) stop(true)
      } else if (packet.type === 'waypoint-preview') {
        setReceipt(prev => {
          if (!prev || prev.status !== 'awaiting' || prev.requestId !== packet.requestId ||
              prev.order.type !== 'army' || (prev.order.action !== 'preview-waypoints' && prev.order.action !== 'preview-march')) return prev
          const ids = new Set(prev.order.unitIds)
          const places = new Set<number>()
          const valid = Number.isSafeInteger(packet.previewId) && packet.previewId > 0 &&
            Array.isArray(packet.stops) && packet.stops.length === ids.size &&
            packet.stops.every((stop: { unitId: string; at: number }) => {
              if (!stop || !ids.delete(stop.unitId) || !Number.isInteger(stop.at) || stop.at < 0 || places.has(stop.at)) return false
              places.add(stop.at)
              return true
            })
          return valid ? { ...prev, status: 'accepted', message: '分散落点已生成',
            preview: { previewId: packet.previewId, stops: packet.stops } }
            : { ...prev, status: 'rejected', message: '预览落点无效，请重新预览' }
        })
      } else if (packet.type === 'ack') {
        setReceipt((prev) =>
          prev && prev.status === 'awaiting' && prev.requestId === packet.requestId &&
          !(prev.order.type === 'army' && (prev.order.action === 'preview-waypoints' || prev.order.action === 'preview-march'))
            ? { ...prev, status: 'accepted', message: '已接令' }
            : prev,
        )
      } else if (packet.type === 'error') {
        const error = packet.message.toLowerCase()
        const reason = messages[error] ?? '命令未生效，请检查当前战况'
        if (releasing.current && releasing.current.requestId === packet.requestId) {
          stop(false)
          notify(reason + '，未确认释放席位，已保留战局入口。')
          return
        }
        if (packet.requestId)
          setReceipt((prev) =>
            prev && prev.requestId === packet.requestId
              ? { ...prev, status: 'rejected', message: reason }
              : prev,
          )
        notify(reason)
        if (!joined || error === 'session replaced') stop(['room not found', 'invalid session'].includes(error))
      } else if (packet.type === 'welcome') {
        const t: Ticket = { type: 'resume', code: packet.code, token: packet.token, localGame, scope }
        current.current = t
        firstStateFor = packet.id
        seat = packet.id
        remember(t, packet.id)
        try { sessionStorage.setItem(currentKey, JSON.stringify(t)) }
        catch { notify('无法保存标签页重连信息，请检查存储权限。') }
        setId(packet.id)
        joined = true
        if (location.search) history.replaceState(null, '', location.pathname)
      } else if (packet.type === 'state') {
        window.clearTimeout(timer)
        if (firstStateFor && current.current) {
          remember(current.current, firstStateFor, packet)
          firstStateFor = ''
        }
        const next = hasTeammate(packet, seat) ? packet.code : ''
        cellCount = next ? packet.state.cells.length : 0
        if (teamCode !== next) {
          teamCode = next
          const send = (at: number) => {
            if (activeSend === send) ping(at)
          }
          activeSend = next ? send : null
          setSignal(next ? { send, notice: null, width: packet.state.width } : null)
        }
        setRoom(packet)
        setConnection('online')
      }
    }
    ws.onclose = () => {
      window.clearTimeout(timer)
      if (socket.current !== ws) return
      if (releasing.current !== null) {
        stop(false)
        notify('未收到释放确认，已保留战局入口。')
        return
      }
      pendingVersions.current.clear()
      socket.current = null
      setSignal(null)
      setReceipt(null)
      if (current.current) setConnection('lost')
      else {
        stop(false)
        notify('无法连接战场，请检查网络后重试')
      }
    }
  }
  useEffect(() => {
    const sync = (event: StorageEvent) => { if (ticketKey(event.key)) refresh() }
    window.addEventListener('storage', sync)
    let session: Ticket | null = null
    try { session = parseTicket(sessionStorage.getItem(currentKey)) }
    catch { notify('无法读取本机重连信息，请检查存储权限。') }
    if (session) {
      try { keepUnknownSession(localStorage, session) }
      catch { notify('无法保存旧联机记录，请检查本机存储空间和权限。') }
    }
    refresh()
    if (session && !blocked(session) && !new URLSearchParams(location.search).has('room')) connect(session)
    return () => {
      window.removeEventListener('storage', sync)
      if (releasing.current) window.clearTimeout(releasing.current.timer)
      socket.current?.close()
      pendingVersions.current.clear()
      socket.current = null
    }
  }, [])
  const previewMarch = useCallback<MarchPreview>((unitId, from, target, cells, receive) => {
    const ws = socket.current
    if (releasing.current !== null || ws?.readyState !== WebSocket.OPEN) return
    const seq = ++marchSeq.current
    marchPending.current = { seq, unitId, from, target, cells, receive }
    ws.send(JSON.stringify({ type: 'march-preview', seq, unitId, target }))
    return () => {
      if (marchPending.current?.seq === seq) marchPending.current = null
    }
  }, [])
  const send: SendCommand = (command, applied) => {
    if (releasing.current !== null || socket.current?.readyState !== WebSocket.OPEN) return
    if (command.type === 'speed') {
      socket.current.send(JSON.stringify(command))
      return
    }
    const requestId = ++serial.current
    if (applied) pendingVersions.current.set(requestId, applied)
    setReceipt({ order: command, requestId, status: 'awaiting', message: '命令发送中' })
    socket.current.send(JSON.stringify({ ...command, requestId }))
  }
  const latest = seats.find(seat => !blocked(seat.ticket))
  return {
    room,
    id,
    connection,
    connectionId: connection === 'online' ? connectionId : null,
    previewMarch: connection === 'online' ? previewMarch : undefined,
    connect,
    ticket: latest?.ticket,
    latestKey: latest?.rowKey,
    saved: seats.map(seat => ({
      rowKey: seat.rowKey, note: seat.note, saveNote: (text: string) => saveNote(seat, text),
      solo: !!seat.ticket.localGame, updated: seat.updated, name: seat.name, commander: seat.commander,
      side: seat.side, theater: seat.theater, minute: seat.minute,
      blocked: blocked(seat.ticket), resume: () => connect(seat.ticket),
    })),
    send,
    signal,
    receipt,
    retry() {
      if (current.current) connect(current.current)
    },
    exit(leave: boolean) {
      if (releasing.current !== null) return
      const ws = socket.current
      if (!leave || ws?.readyState !== WebSocket.OPEN) {
        if (!leave && room && current.current && id && ws?.readyState === WebSocket.OPEN)
          remember(current.current, id, room)
        stop(false)
        if (leave) notify('尚未连接战场，已保留战局入口。')
        return
      }
      // 只有同一连接上同编号的释放回执可删除本席记录，正常关闭也不能作为释放成功的依据。
      const requestId = ++serial.current
      const timer = window.setTimeout(() => {
        stop(false)
        notify('未确认释放席位，已保留战局入口。')
      }, 12000)
      releasing.current = { requestId, timer }
      ws.send(JSON.stringify({ type: 'leave', requestId }))
    },
  }
}
