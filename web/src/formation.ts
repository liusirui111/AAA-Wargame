import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ButtonHTMLAttributes } from 'react'
import type { Army, ArmyOrder, FieldOrders, LineMode, Room, Side, Unit } from './types'
import { appliedVersion, type SendCommand, type Receipt } from './session'
import { sectorFor, sectorsFor } from './victory'
import type { useOrders } from './Orders'
import { armySnapshot, writesLine } from './map/armySnapshot'
import { stageOrder } from './map/stageOrder'
import { playCue } from './sound'

export function armyName(id: number) {
  return '第' + '一二三四五六七八'[id - 1] + '集团军'
}
export function formationStatus(a: Army) {
  if (a.mode === 'idle') return '待命'
  if (a.paused) return '已暂停'
  return a.mode === 'attack' ? '进攻' : '布防'
}
const slots = Array.from({ length: 8 }, (_, i) => i + 1)

export function canCommand(s: Room['state'], side: Side, unit: Unit) {
  return unit.side === side && (!s.commandNation || unit.nation === s.commandNation)
}

export function useFormation(
  room: Room,
  side: Side,
  single: ReturnType<typeof useOrders>,
  send: SendCommand,
  receipt: Receipt | null,
  focus: (at: number, overview?: number[], overviewArmy?: number) => void,
  notify: (msg: string) => void,
  pointerFocused: (button: HTMLButtonElement) => boolean,
) {
  const s = room.state
  const own = s.units.filter(u => canCommand(s, side, u))
  const ownIds = new Set(own.map(u => u.id))
  // 军号由同阵营共享，只有全员归本席指挥的军才能接令。
  const allied = (s.armies ?? []).filter(a => a.side === side)
  const armies = allied.filter(a => !s.commandNation || (a.members.length && a.members.every(id => ownIds.has(id))))
    .sort((a, b) => a.id - b.id)
  const [activeId, setActiveId] = useState<number | null>(null)
  const [selection, setSelection] = useState<{ token: object; picked: Record<string, number | undefined> }>()
  const picked = selection?.picked
  const [batch, setBatch] = useState<string[]>([])
  const [stroke, draw] = useState<{ mode: LineMode; base: string; manual: string } | null>(null)
  const drawing = stroke?.mode ?? null
  const [appending, setAppending] = useState(false)
  const [box, setBox] = useState(false)
  const pending = useRef<ArmyOrder | null>(null)
  const active = armies.find((a) => a.id === activeId)
  const landRules = (room.rules ?? 0) >= 5
  const hasPlan = !!active && active.mode !== 'idle'
  const queued = active?.queue?.length ?? 0
  const group = own.filter((u) => (active?.members ?? batch).includes(u.id))
  const ids = group.length ? group.map((u) => u.id) : single.own ? [single.sel!.id] : []
  const snapshot = active && armySnapshot(active)
  // 追加阶段保留手操。最终是否追加还取决于松手时的 Shift，手操只在覆盖时核对。
  const base = JSON.stringify([side, activeId, snapshot && { ...snapshot, manual: undefined }])
  // 同一支手操部队即使重发相同目标，房间也会更新版本。行军位置和进度不参与比较。
  const revision = active && room.manualRevisions?.[active.id]
  const manual = JSON.stringify([snapshot?.manual, revision])
  // 一次手势绑定同一次选军与画线，取消后即使重选相同军号、同一模式也不能复用。
  const appendToken = useMemo(() => ({ expectedArmy: snapshot }), [base, stroke, box, batch])
  const lineToken = useMemo(() => ({ appendToken, manual }), [appendToken, manual])
  const currentToken = useRef<typeof lineToken | null>(lineToken)
  useLayoutEffect(() => {
    currentToken.current = lineToken
    if (stroke && stroke.base !== base) staleLine()
  }, [lineToken])
  function staleLine() {
    cancelInput()
    notify('集团军计划或编制已变更，请重新画线')
  }
  const available = slots.find((id) => !allied.some((a) => a.id === id))
  const labels = sectorsFor(s)
  const sectorMembers = [0, 1, 2].map((n) => own.filter((u) => sectorFor(s, u.at) === n))
  const sectors = sectorMembers.map(group => group.length)
  // 与服务端逐区分配顺序一致，优先使用战区同号，冲突时取首个空号。
  const used = new Set(allied.map(a => a.id))
  const sectorArmyIds = sectors.map((count, i) => {
    if (!count) return undefined
    const id = used.has(i + 1) ? slots.find(n => !used.has(n)) : i + 1
    if (id) used.add(id)
    return id
  })
  const needed = sectors.filter(Boolean).length
  const canOrganize = !s.winner && !armies.length && !own.some(u => u.general) &&
    needed >= (s.commandNation ? 1 : 2) && sectorArmyIds.filter(Boolean).length === needed
  function organize(expectedSectors: NonNullable<ArmyOrder['expectedSectors']>) {
    if (canOrganize) return order({ type: 'army', action: 'organize', armyId: 0, expectedSectors })
  }
  function transferSector(army: Army, sector: number) {
    if (sector !== 0 && sector !== 1 && sector !== 2 && sector !== 3) return
    if ((army.sector ?? 0) === sector) return
    order({ type: 'army', action: `sector-${sector}`, armyId: army.id })
  }
  function setSectorPaused(sector: number, paused: boolean, expectedArmyIds: number[]) {
    if (!expectedArmyIds.length) return
    order({ type: 'army', action: paused ? 'sector-pause' : 'sector-resume', armyId: sector, expectedArmyIds })
  }
  const owner = (id: string) => armies.find((a) => a.members.includes(id))
  const busy = receipt?.order.type === 'army' && receipt.status === 'awaiting'
  // 只有整张版本表缺省才是旧协议。同军重选、重建、换目标和同值重发都要结束原手势。
  const focusRevision = room.focusRevisions === undefined ? undefined : (active && room.focusRevisions?.[active.id]) ?? null
  const focusIdentity = active && room.rosterRevisions?.armyIdentities?.[active.id]
  const focusToken = useMemo(() => ({ revision: focusRevision, fireAt: active?.fireAt }),
    [side, room.code, batch, active?.id, active?.fireAt, focusIdentity, focusRevision, busy, stroke, box])
  const staleFocus = () => notify('集火指令已变化，请重新选择目标')
  // 选中一支、临时选区、整军和未选中时的全军共用一个开关。
  const scopedGuns = own.filter((u) => u.kind === 'artillery' && (active ? active.members.includes(u.id) : !ids.length || ids.includes(u.id)))
  // 溃退炮兵不能接令，重整炮兵可预设开关，结束重整后再自动选敌。
  const guns = scopedGuns.filter((u) => !u.routed)
  const skipped = scopedGuns.length - guns.length
  const regrouping = guns.filter((u) => (u.regroupUntil ?? 0) > s.minute).length
  const fireHint = [skipped ? '跳过溃退炮兵 ' + skipped + ' 支' : '',
    regrouping ? '重整炮兵 ' + regrouping + ' 支仅预设开关，重整结束后生效' : ''].filter(Boolean).join('，')
  const autoCount = guns.filter((u) => u.autoBarrage).length
  const expectedGuns = guns.map(u => ({ id: u.id, autoBarrage: !!u.autoBarrage }))
  const gunKey = JSON.stringify(expectedGuns.slice().sort((a, b) => a.id.localeCompare(b.id)))
  const fireScope = active ? '本军' : ids.length === 1 ? '本部' : ids.length ? '所选' : '全军'
  const fireBusy =
    busy ||
    (receipt?.status === 'awaiting' &&
      receipt.order.type === 'tactic' &&
      receipt.order.action === 'auto-barrage')
  // 换军再切回也使旧手势失效，普通行军更新保留手势。
  const fireToken = useMemo(() => ({}), [room.code, side, active?.id, focusIdentity, fireScope, gunKey, fireBusy, drawing])
  function toggleFire() {
    if (!guns.length || fireBusy || drawing || s.winner) return
    if (fireHint) notify(fireHint)
    const enable = autoCount !== guns.length
    if (!active && ids.length === 1) {
      send({ type: 'tactic', unitId: guns[0].id, action: 'auto-barrage', target: enable ? 1 : 0 })
      return
    }
    order({
      type: 'army',
      armyId: active?.id ?? 0,
      action: enable ? 'fire-on' : 'fire-off',
      ...(active ? { expectedGuns } : { unitIds: guns.map((u) => u.id) }),
    })
  }
  const isBatch = group.length > 0
  const member = !active && !isBatch && single.own ? single.sel : undefined
  const home = member && owner(member.id)
  const manualMember = member && home?.manual?.includes(member.id) ? member : undefined
  const returnBlock = receipt?.status === 'awaiting' ? '等待回执'
    : drawing || box ? '请结束绘制或框选'
    : home?.mode === 'idle' ? '本军暂无计划'
    : manualMember?.routed ? '溃退中'
    : manualMember?.stance === 'withdraw' ? '撤离中'
    : (manualMember?.regroupUntil ?? 0) > s.minute ? '重整中'
    : ''
  // 按下与松开之间可能收到新手令。旧手势不能借用刷新后的版本号覆盖队友。
  const roster = room.rosterRevisions
  // 清除会撤销集火和后续阶段。按住期间即使计划改回原样，也不能沿用旧手势。
  const clearKey = useMemo(() => ({ lineToken, focusToken }), [lineToken, focusToken])
  const press = useRef<{ button: HTMLButtonElement; key: string | object } | null>(null)
  function rosterKey(army: Army) {
    return JSON.stringify([side, army.id, roster?.armies[army.id], [...army.members].sort()])
  }
  function disbandKey(army: Army) {
    return JSON.stringify([rosterKey(army), room.manualRevisions?.[army.id]])
  }
  function controlButton(army: Army, action: 'pause' | 'resume' | 'return-unit' | 'assign' | 'disband' | 'clear', run: () => void): ButtonHTMLAttributes<HTMLButtonElement> {
    const key = action === 'assign'
      ? JSON.stringify([rosterKey(army), ids.map(id => [id, roster?.units[id]])])
      : action === 'disband' ? disbandKey(army)
      : action === 'clear' ? clearKey
      : JSON.stringify([side, army.id, action, army.paused, manualMember?.id, room.manualRevisions?.[army.id]])
    return guardedButton(key, action === 'clear', run)
  }
  function guardedButton(key: string | object, requirePress: boolean, run: () => void): ButtonHTMLAttributes<HTMLButtonElement> {
    return {
      onPointerDown: e => { if (e.button === 0) press.current = { button: e.currentTarget, key } },
      onPointerCancel: e => { if (press.current?.button === e.currentTarget) press.current = null },
      onBlur: e => { if (press.current?.button === e.currentTarget) press.current = null },
      onKeyDown: e => {
        if (e.key !== ' ' && e.key !== 'Enter') return
        // 快速回执可能让原按钮保留焦点。鼠标操作后的空格交给战场调速，不生成新的军令手势。
        if (e.key === ' ' && pointerFocused(e.currentTarget)) {
          e.preventDefault()
          return
        }
        e.stopPropagation()
        if (e.repeat) e.preventDefault()
        else press.current = { button: e.currentTarget, key }
      },
      onClick: e => {
        const start = press.current
        press.current = null
        if (requirePress && e.detail > 0 && start?.button !== e.currentTarget) return
        if (start?.button === e.currentTarget && start.key !== key)
          return notify('集团军指令已变更，请核对后重试')
        run()
      },
    }
  }
  function returnMember() {
    if (!manualMember || !home || returnBlock || s.winner) return
    single.reset()
    order({ type: 'army', action: 'return-unit', armyId: home.id, unitIds: [manualMember.id] })
  }
  const engaged = !!(isBatch || drawing)
  const canIssue = ids.length > 0 && !!(active || available)
  function clear() {
    currentToken.current = null
    setActiveId(null)
    setBatch([])
    setSelection(undefined)
    setBox(false)
    draw(null)
    setAppending(false)
    pending.current = null
  }
  function selectSingle(u?: Unit) {
    clear()
    single.choose(u)
  }
  function selectArmy(a: Army, center = false) {
    if (!armies.some(army => army.id === a.id)) return
    clear()
    single.choose()
    setActiveId(a.id)
    if (center) {
      const units = own.filter((u) => a.members.includes(u.id))
      const commander = units.find((u) => u.fighting) ?? units[Math.floor(units.length / 2)]
      if (commander) focus(commander.at)
    }
    playCue('select')
  }
  function select(unitIds: string[], additive = false) {
    const next = new Set(additive ? ids : [])
    for (const id of new Set(unitIds)) {
      if (additive && next.has(id)) next.delete(id)
      else next.add(id)
    }
    const members = own.filter((u) => next.has(u.id))
    const same = armies.find(
      (a) => a.members.length === members.length && a.members.every((id) => next.has(id)),
    )
    if (same) {
      selectArmy(same)
      return
    }
    if (members.length <= 1) {
      selectSingle(members[0])
      return
    }
    clear()
    single.choose()
    setBatch(members.map((u) => u.id))
    // 增减选区不能刷新保留成员的旧手令。
    if (roster) setSelection({ token: {}, picked: Object.fromEntries(members.map(u => [u.id,
      additive && ids.includes(u.id) && !active ? selectedVersion(u.id) : roster.units[u.id],
    ])) })
    playCue('select')
  }
  function selectedVersion(id: string) {
    return batch.length ? picked?.[id] : single.sel?.id === id ? single.selectedRevision : undefined
  }
  const selectionKey = JSON.stringify(ids.map(id => [id, selectedVersion(id)]))
  function outdated(list: string[]) {
    return !!roster && list.some(id => {
      const v = roster.units[id]
      return !Number.isSafeInteger(v) || v < 1 || v !== selectedVersion(id)
    })
  }
  function order(cmd: ArmyOrder) {
    if (s.winner || busy) return
    if (s.commandNation) {
      const creating = cmd.action === 'form' || ((cmd.action === 'attack' || cmd.action === 'defend') && !!cmd.unitIds)
      const sector = ['organize', 'sector-pause', 'sector-resume'].includes(cmd.action)
      const foreignArmy = (id: number) => !armies.some(a => a.id === id)
      const unavailable = creating ? allied.some(a => a.id === cmd.armyId) : foreignArmy(cmd.armyId)
      if (cmd.unitIds?.some(id => !ownIds.has(id)) ||
          cmd.expectedSectors?.some(group => group.some(id => !ownIds.has(id))) ||
          cmd.expectedArmyIds?.some(foreignArmy) ||
          (!sector && cmd.armyId && unavailable))
        return notify('该编制不在本国指挥范围，请重新选择')
    }
    // 本部归队时没有选中整军，须按命令指向的军号取当前视图的修订号。
    if (room.manualRevisions !== undefined &&
        (cmd.action === 'return-unit' || cmd.action === 'resume' || cmd.action === 'pause')) {
      const expectedManualRevision = room.manualRevisions[cmd.armyId]
      if (!Number.isSafeInteger(expectedManualRevision) || expectedManualRevision < 1)
        return notify('集团军指令已变更，请重新选择')
      cmd = { ...cmd, expectedManualRevision }
    }
    // 编入按实际发送的部队顺序逐一核对，解散只绑定目标军。
    if (roster !== undefined && (cmd.action === 'assign' || cmd.action === 'disband')) {
      const army = roster.armies[cmd.armyId]
      const units = cmd.action === 'assign' ? cmd.unitIds?.map(id => roster.units[id]) : undefined
      if (![army, ...(units ?? [])].every(v => Number.isSafeInteger(v) && v > 0) ||
          (cmd.action === 'assign' && !units?.length)) return notify('编制已变化，请重新选择')
      cmd = { ...cmd, expectedRoster: units ? { army, units } : { army } }
    }
    if (cmd.action === 'clear') {
      // 手操名单不变也可能刚收到新路线；没有本军版本时不发送无保护的清除。
      if (!active || active.id !== cmd.armyId || !snapshot || !hasPlan ||
          revision === undefined || !Number.isSafeInteger(revision) || revision < 1)
        return notify('集团军指令已变更，请重新选择')
      // 旧房间没有集火版本表。新版即使同格重发，也要核对按下时的集火版本。
      if (focusRevision === null || focusRevision !== undefined && (!Number.isSafeInteger(focusRevision) || focusRevision < 1))
        return notify('集团军集火已变更，请核对后重试')
      const guard = focusRevision === undefined ? {} : { focusRevision }
      cmd = { ...cmd, expectedArmy: { ...snapshot, manualRevision: revision, fireAt: active.fireAt ?? -1, ...guard } }
    }
    if (writesLine(cmd.action) && active) {
      const later = cmd.action === 'queue-defend' || cmd.action === 'queue-attack'
      if (currentToken.current?.appendToken !== appendToken || cmd.armyId !== active.id || !group.length) return
      if (!later && (currentToken.current !== lineToken || (stroke && stroke.manual !== manual))) return staleLine()
      if (!later && room.manualRevisions !== undefined && (revision === undefined || !Number.isSafeInteger(revision) || revision < 1))
        return staleLine()
      const expectedArmy = later && stroke ? appendToken.expectedArmy : snapshot
      cmd = { ...cmd, expectedArmy: !later && expectedArmy && revision !== undefined
        ? { ...expectedArmy, manualRevision: revision } : expectedArmy }
    }
    if (roster && cmd.unitIds && !active && (cmd.action === 'preview-waypoints' || cmd.action === 'preview-march' ||
        cmd.action === 'form' || cmd.action === 'attack' || cmd.action === 'defend')) {
      if (outdated(cmd.unitIds) || batch.length && ids.length !== batch.length)
        return notify('所选部队或命令已变化，请重新选兵')
      // 只在选兵版本与当前值完全一致时构造报文，顺序必须跟随实际发送的成员。
      cmd = { ...cmd, expectedRoster: { units: cmd.unitIds.map(id => roster.units[id]) } }
    }
    pending.current = cmd
    if ((cmd.action === 'commit-waypoints' || cmd.action === 'commit-march') && receipt?.preview && receipt.preview.previewId === cmd.previewId) {
      // 只接续本次预览实际参与的成员。重新框选同一批编号也属于新选区。
      const members = receipt.preview.stops.map(stop => stop.unitId)
      send(cmd, changes => setSelection(current => {
        if (!current || current.token !== selection?.token) return current
        const next = { ...current.picked }
        for (const id of members) {
          if (Object.hasOwn(next, id)) next[id] = appliedVersion(next[id], changes[id])
        }
        return { ...current, picked: next }
      }))
    } else send(cmd)
    return cmd
  }
  function issue(action: ArmyOrder['action'], params: Partial<ArmyOrder> = {}) {
    if (!active) return
    if (writesLine(action)) {
      order({ type: 'army', action, armyId: active.id, ...params })
      cancelInput()
      return
    }
    if (action !== 'appoint') cancelInput()
    if (action === 'next-stage' || action === 'undo-stage') {
      const cmd = stageOrder(active, action)
      if (cmd) order(cmd)
      return
    }
    order({ type: 'army', action, armyId: active.id, ...params })
  }
  function form() {
    if (active || !ids.length) return
    if (!available) {
      notify('已编满 8 个集团军，可将选中的部队编入现有集团军')
      return
    }
    order({ type: 'army', action: 'form', armyId: available, unitIds: ids })
  }
  function assign(a: Army) {
    const additions = ids.filter((id) => !a.members.includes(id))
    if (additions.length) order({ type: 'army', action: 'assign', armyId: a.id, unitIds: additions })
  }
  function line(mode: LineMode, append = false) {
    if (!ids.length) {
      notify('先框选己方部队，或从下方选择集团军')
      return
    }
    if (!canIssue) {
      notify('已编满 8 个集团军，请先选择一个集团军')
      return
    }
    if (append && active && !hasPlan) {
      notify('本军暂无计划，不能追加阶段')
      return
    }
    if (append && hasPlan && !canAppend()) return
    const next = hasPlan && append
    if (drawing === mode && next === appending) {
      cancelInput()
      return
    }
    single.reset()
    setBox(false)
    setAppending(next)
    draw({ mode, base, manual })
  }
  function canAppend() {
    if (!landRules) notify('房间使用旧版规则，不能追加阶段')
    else if (queued >= 3) notify('已排满四个阶段，按 Ctrl + Z 撤回末段')
    else return true
    return false
  }
  function onDraw(
    path: number[],
    append = false,
    mode: LineMode | null = drawing ?? (append ? 'attack' : null),
  ) {
    if (!mode || !canIssue || currentToken.current?.appendToken !== appendToken) return
    if (stroke && stroke.base !== base) return staleLine()
    // 队友在选点时解散了本军，禁止把军令转给剩余选区或单兵。
    if (activeId !== null && !active) {
      cancelInput()
      return
    }
    if (busy) {
      notify('前一道军令正在同步，请稍后再画')
      return
    }
    const later = (append || appending) && hasPlan
    if ((appending || (append && active)) && !hasPlan) {
      cancelInput()
      notify('原计划已取消，请重新画线')
      return
    }
    if (later && !canAppend()) return
    if (!path.length || path.length > 96 || path.every((at) => s.cells[at]?.terrain === 'river')) {
      notify('请画一条经过陆地或桥梁的线，最多 96 格')
      return
    }
    order({
      type: 'army',
      action: later ? `queue-${mode}` : mode,
      armyId: active?.id ?? available!,
      line: path,
      ...(!active ? { unitIds: ids } : {}),
    })
    cancelInput()
  }
  function cancelInput() {
    if (stroke) currentToken.current = null
    draw(null)
    setAppending(false)
    setBox(false)
  }
  function cancel() {
    if (drawing || box) cancelInput()
    else if (isBatch) selectSingle()
  }
  function toggleBox() {
    draw(null)
    setAppending(false)
    single.reset()
    setBox((v) => !v)
  }
  // 仅处理本机仍在等待的命令。收到回执前玩家若已改选，保持新的选择。
  useEffect(() => {
    if (
      !receipt ||
      receipt.order.type !== 'army' ||
      receipt.order !== pending.current ||
      receipt.status === 'awaiting'
    )
      return
    pending.current = null
    if (receipt.status === 'rejected') return
    const cmd = receipt.order
    // 批量续站沿用临时选择，零号不代表集团军。
    if (cmd.action === 'preview-march' || cmd.action === 'commit-march') {
      if (cmd.action === 'commit-march') notify('已下达分散行军令')
      return
    }
    if (cmd.action === 'preview-waypoints' || cmd.action === 'commit-waypoints') {
      if (cmd.action === 'commit-waypoints') notify('已为本批部队各追加一站')
      return
    }
    // 单支归队不切换为整军选择，也不影响其他成员的手动命令。
    if (cmd.action === 'return-unit') {
      notify('本部归队已确认')
      return
    }
    // 战区军令使用战区编号，不按同号集团军查找或切换当前选择。
    if (cmd.action.startsWith('sector-')) return
    if (cmd.action === 'fire-on' || cmd.action === 'fire-off') return
    if (cmd.action === 'queue-attack' || cmd.action === 'queue-defend') {
      notify('已追加' + (cmd.action === 'queue-attack' ? '进攻线' : '防线') + '，当前阶段站稳后执行')
    } else if (cmd.action === 'undo-stage') notify('已撤回末段，当前任务照常执行')
    if (cmd.action === 'organize') {
      clear()
      single.choose()
      notify(
        armies
          .map((a) => labels[(a.sector || a.id) - 1] + ' · 第' + a.id + '军 ' + a.members.length + ' 支')
          .join('　'),
      )
      return
    }
    const a = armies.find((item) => item.id === cmd.armyId)
    if (!a) {
      clear()
      return
    }
    if (cmd.unitIds && cmd.action !== 'remove') selectArmy(a)
  }, [receipt])
  useEffect(() => {
    if (s.winner || (activeId !== null && !active) || (!ids.length && drawing)) clear()
  }, [s.winner, activeId, active?.id, ids.length, drawing])
  function handleCell(at: number, right: boolean, append = false) {
    if (s.winner) return false
    if (drawing) {
      if (right) cancel()
      else onDraw([at], append)
      return true
    }
    if (!right && !single.mode && !single.own && !s.units.some((u) => u.at === at)) {
      const plans = armies.filter(
        (a) =>
          a.front?.includes(at) ||
          a.offensive?.includes(at) ||
          a.queue?.some((stage) => stage.line.includes(at)),
      )
      if (plans.length) {
        const index = plans.findIndex((a) => a === active)
        selectArmy(plans[(index + 1) % plans.length])
        return true
      }
    }
    if (!isBatch) return false
    if (right) onDraw([at], append, append ? 'attack' : 'defend')
    else selectSingle(s.units.find((u) => u.at === at))
    return true
  }
  function hotkey(e: KeyboardEvent) {
    if (s.winner || e.altKey || e.metaKey) return false
    const k = e.key.toLowerCase()
    if (e.ctrlKey) {
      if (k === 'z' && !e.shiftKey && active && queued && !drawing) {
        issue('undo-stage')
        return true
      }
      if (k !== 'a') return false
      select(own.map((u) => u.id))
      return true
    }
    if (k === 'escape' && (engaged || box)) {
      cancel()
      return true
    }
    if (k === 'b') {
      toggleBox()
      return true
    }
    if (k === 't' && guns.length && !single.mode && !drawing) {
      toggleFire()
      return true
    }
    if (/^[1-8]$/.test(k)) {
      const a = armies.find((a) => a.id === Number(k))
      if (a) selectArmy(a, true)
      return true
    }
    if (k === 'g') {
      form()
      return true
    }
    if (k === 'f' || k === 'a') {
      line(k === 'f' ? 'defend' : 'attack', e.shiftKey)
      return true
    }
    if (k === 'enter' && e.shiftKey && active && queued && !drawing) {
      if (active.paused) notify('先恢复计划才能进入下一阶段')
      else issue('next-stage')
      return true
    }
    if (k === 'c' && ids.length) {
      const positions = own.filter((u) => ids.includes(u.id)).map((u) => u.at)
      focus(positions[0], positions, active?.id)
      return true
    }
    if (k === 's' && active && active.mode !== 'idle') {
      issue(active.paused ? 'resume' : 'pause')
      return true
    }
    return false
  }
  const field: FieldOrders = {
    focusToken, staleFocus,
    lineToken, appendToken, staleLine: () => notify('画线期间选择或计划已变更，请重新画线'),
    appending,
    quickStage: landRules && hasPlan && !box ? 'attack' : undefined,
    selected: isBatch || drawing ? ids : [],
    activeId: active?.id ?? null,
    drawing,
    box,
    onSelect: select,
    onDraw,
    cancel,
  }
  return {
    selectionKey,
    focusToken,
    staleFocus,
    waypoints: { side, receipt, order, outdated, versions: roster?.units },
    landRules,
    queued,
    appending,
    focus,
    armies,
    active,
    own,
    ids,
    group,
    drawing,
    box,
    field,
    engaged,
    owner,
    isBatch,
    manualMember,
    returnBlock,
    disbandKey,
    controlButton,
    returnMember,
    canIssue,
    busy,
    available,
    selectSingle,
    selectArmy,
    select,
    issue,
    form,
    assign,
    line,
    cancel,
    toggleBox,
    hotkey,
    handleCell,
    canOrganize,
    sectorArmyIds,
    sectorMembers,
    sectors,
    labels,
    organize,
    organizeReceipt: receipt?.order.type === 'army' && receipt.order.action === 'organize' ? receipt : null,
    transferSector,
    setSectorPaused,
    sectorFailure: receipt?.status === 'rejected' && receipt.order.type === 'army' &&
      (receipt.order.action === 'sector-pause' || receipt.order.action === 'sector-resume')
      ? { sector: receipt.order.armyId, message: receipt.message } : null,
    guns,
    autoCount,
    fireHint,
    skipped,
    fireScope,
    fireBusy,
    toggleFire,
    fireButton: guardedButton(fireToken, true, toggleFire),
  }
}
export type Formation = ReturnType<typeof useFormation>
