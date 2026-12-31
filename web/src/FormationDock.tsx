import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import {
  ArrowUpRight,
  Check,
  ChevronRight,
  CirclePause,
  Crosshair,
  Flag,
  ListChecks,
  MousePointer2,
  Pause,
  Play,
  Plus,
  Scan,
  Shield,
  Swords,
  Trash2,
  Users,
  X,
} from 'lucide-react'
import { Modal, coords, kinds } from './common'
import type { Army, State, Unit } from './types'
import { ArmyOfficer, officersFor } from './Staff'
import { OrganizeButton } from './OrganizeButton'
import { OperationsBar } from './OperationsBar'
import { FrontEditor } from './FrontEditor'
import BatchStops from './BatchStops'
import { armyColor } from './armyColors'
import { armyName, formationStatus, type Formation } from './formation'
import { defenseGaps, defensePatrol, nextGap, type DefenseGap } from './map/defenseGaps'
import { lineCoverage } from './map/fieldInput'
import { marchBlockers } from './map/blockedMarch'
import { manualPatrol } from './map/manualPatrol'
import './formation.css'
import './manual-patrol.css'

function accent(id: number): CSSProperties {
  return { '--army': armyColor(id) } as CSSProperties
}

export function ArmyBadge({ army }: { army: Army }) {
  return (
    <i className="division-badge" style={accent(army.id)} title={armyName(army.id)}>
      {army.id}
    </i>
  )
}

function ManualPatrol({ army, f }: { army: Army; f: Formation }) {
  const [last, setLast] = useState<string>()
  const current = !f.isBatch && f.ids.length === 1 && army.members.includes(f.ids[0]) ? f.ids[0] : undefined
  const patrol = manualPatrol(army, f.own, current ?? last)
  const selected = !!current && f.manualMember?.id === current
  const button = useRef<HTMLButtonElement>(null)
  // 选择单支后，归队、编入和炮击按钮会改变栏宽。只滚动军列表，不移动战场页面。
  useLayoutEffect(() => {
    const control = button.current
    const slot = control?.parentElement
    const list = slot?.parentElement
    if (!selected || !control || !slot || !list) return
    const bounds = list.getBoundingClientRect()
    // 窄屏放不下整军时优先保留轮巡入口，避免连续定位时来回横跳。
    const item = (slot.offsetWidth > list.clientWidth ? control : slot).getBoundingClientRect()
    if (item.right > bounds.right) list.scrollLeft += item.right - bounds.right
    else if (item.left < bounds.left) list.scrollLeft += item.left - bounds.left
  }, [selected, current])
  if (!patrol) return null
  const { count, next } = patrol
  const action = count > 1 ? '轮巡' : '定位'
  const hint = (count > 1 ? '每次按编制顺序定位一支，循环查看。下一支 ' : '选中并定位 ') +
    next.name + '。只定位，不归队。' + (army.paused ? '本军仍暂停。' : '')
  return (
    <button type="button" ref={button} className="manual-patrol" data-current={selected}
      aria-label={armyName(army.id) + '手动 ' + count + ' 支，' + action}
      aria-description={hint} title={hint}
      onKeyDown={e => {
        // 交给按钮原生激活，避免鼠标点过之后按空格触发战场调速。
        if (e.key === ' ' || e.key === 'Enter') e.stopPropagation()
      }}
      disabled={!!f.drawing || f.box}
      onClick={() => {
        setLast(next.id)
        f.selectSingle(next)
        f.focus(next.at)
      }}>
      手动 <b>{count}</b> {action}
    </button>
  )
}

export function FormationBar({ f, sector }: { f: Formation; sector: number }) {
  const [overview, showOverview] = useState(false)
  const homeSlot = useRef<HTMLDivElement>(null)
  const patrolTap = useRef<{ button: HTMLButtonElement; time: number; x: number; y: number } | null>(null)
  const pool = f.own
  const unit = f.ids.length === 1 ? f.owner(f.ids[0]) : null
  const returnHint = '停止本部手动行军，恢复集团军自动指挥。' + (unit?.paused ? '本军仍暂停，恢复计划后执行。' : '其他部队不变。')
  const guns = f.guns.length
  const all = guns > 0 && f.autoCount === guns
  const scope = f.fireScope + '自动炮击'
  return (
    <nav className="formation-bar" aria-label="集团军快捷栏" onClickCapture={e => {
      // 首次选兵会移动军栏。原地连点只允许继续轮巡，不能误按移到手指下的其他军令。
      const button = (e.target as Element).closest('button')
      const last = patrolTap.current
      patrolTap.current = null
      if (!button || !e.detail) return
      if (button.classList.contains('manual-patrol')) {
        patrolTap.current = { button, time: e.timeStamp, x: e.clientX, y: e.clientY }
      } else if (last?.button.isConnected && e.timeStamp - last.time < 350 &&
          Math.hypot(e.clientX - last.x, e.clientY - last.y) < 10) {
        // 同一串连点沿用首次轮巡的时间，拦住第三击且不延长保护窗口。
        patrolTap.current = last
        e.stopPropagation()
        last.button.focus({ preventScroll: true })
      }
    }}>
      {f.armies.length > 0 && (
        <button className="field-select sector-open" aria-label="战区总览"
          disabled={!!f.drawing || f.box} onClick={() => showOverview(true)}>
          战区总览
        </button>
      )}
      {overview && <SectorOverview f={f} close={() => showOverview(false)} />}
      <button
        aria-pressed={f.box}
        className="field-select"
        title="触屏框选或点选增减 · B"
        onClick={f.toggleBox}
      >
        <Scan size={15} />
        {f.box ? '正在框选' : '框选'}
        <kbd>B</kbd>
      </button>
      <button
        className="field-select"
        title="选中全部己方部队 · Ctrl + A"
        onClick={() => f.select(pool.map((u) => u.id))}
      >
        <Users size={14} />
        全选
      </button>
      {f.canOrganize && (
        <OrganizeButton f={f} className="field-select organize" label="按战区编组">
          <ListChecks size={15} />
          一键按战区编组
        </OrganizeButton>
      )}
      {unit && f.manualMember && (
        <button type="button" className="return-member" aria-label="本部归队"
          disabled={!!f.returnBlock} {...f.controlButton(unit, 'return-unit', () => {
            // 发送后入口会禁用并随回执消失，焦点留在本军，末支归队时回到军号。
            f.returnMember()
            const target = (unit.manual?.length ?? 0) > 1 ? '.manual-patrol' : 'button:first-child'
            homeSlot.current?.querySelector<HTMLButtonElement>(target)?.focus()
          })}
          aria-description={f.returnBlock || returnHint} title={f.returnBlock || returnHint}>
          本部归队
          <small>{f.returnBlock || (unit.paused ? '停手动行军 · 全军仍暂停' : '停手动行军 · 恢复自动指挥')}</small>
        </button>
      )}
      {/* 极窄屏上自动炮击可能撑宽网格，限制横滚窗口，保证末军轮巡按钮能滚到屏内。 */}
      <div className="formation-slots"
        style={f.armies.some(a => a.manual?.length) ? { maxWidth: 'calc(100vw - 12px)' } : undefined}>
        {f.armies.map((a) => (
          <div className="formation-slot" style={accent(a.id)} key={a.id} ref={unit === a ? homeSlot : undefined}>
            <button
              aria-label={'选择' + armyName(a.id)} disabled={!!f.drawing}
              aria-pressed={a === f.active}
              onClick={() => f.selectArmy(a, true)}
              title={
                armyName(a.id) +
                ' · ' +
                formationStatus(a) +
                ' · ' +
                a.members.length +
                ' 支部队 · 数字键 ' +
                a.id
              }
            >
              <ArmyBadge army={a} />
              <span>{armyName(a.id)}</span>
              <b>{a.members.length}</b>
              {a.paused ? (
                <Pause />
              ) : a.mode === 'attack' ? (
                <Swords />
              ) : a.mode === 'defend' ? (
                <Shield />
              ) : null}
            </button>
            {!!a.manual?.length && <ManualPatrol army={a} f={f} />}
            {!f.active && f.ids.some((id) => !a.members.includes(id)) && (
              <button
                className="transfer"
                title={'编入' + armyName(a.id)}
                aria-label={'编入' + armyName(a.id)}
                {...f.controlButton(a, 'assign', () => f.assign(a))}
                disabled={f.busy || !!f.drawing}
              >
                <Plus />
              </button>
            )}
          </div>
        ))}
        {!f.armies.length && !f.ids.length && (
          <span className="formation-tip">
            {sector ? '选择本区部队' : '框选或 Shift 加选'} · G 编组 · F 防线 · A 进攻线
          </span>
        )}
        {unit && !f.active && (
          <button disabled={!!f.drawing} onClick={() => f.selectArmy(unit)} className="home-army">
            <ChevronRight />
            回到{armyName(unit.id)}
          </button>
        )}
      </div>
      {f.ids.length === 1 && !f.isBatch && !f.drawing && f.available && !unit && (
        <button key={f.selectionKey} className="field-select" onClick={f.form} disabled={f.busy}>
          <Plus size={14} />
          创建集团军 <kbd>G</kbd>
        </button>
      )}
      {guns + f.skipped > 0 && !f.drawing && (
        <button
          className="fire-switch"
          disabled={f.fireBusy || !guns}
          aria-pressed={all ? true : f.autoCount ? 'mixed' : false}
          aria-label={f.fireHint ? scope + ' · ' + f.fireHint : scope}
          title={
            (!guns ? '暂无可操作炮兵 · ' : all ? '关闭' : '开启') +
            scope + (f.fireHint ? ' · ' + f.fireHint : '') +
            ' · T｜只炮击 2 至 4 格内的目视敌军，避开友军。每次消耗 25 补给。点击只影响当前炮兵。'
          }
          {...f.fireButton}
        >
          <Crosshair size={15} />
          <span>{f.fireScope}</span>自动炮击
          <b>{!guns ? '跳过' + f.skipped : guns === 1 ? (all ? '开' : '关') : f.autoCount + ' / ' + guns}</b>
          <kbd>T</kbd>
        </button>
      )}
      {!f.ids.length && !guns && <span className="formation-cap">{f.armies.length} / 8 集团军</span>}
    </nav>
  )
}

function SectorOverview({ f, close }: { f: Formation; close: () => void }) {
  const names = ['未分配', ...f.labels]
  return (
    <Modal title="战区总览" close={close}>
      <div className="sector-overview">
        <p>点击军名定位。暂停战区计划会清除自动行军路线和本段进度。恢复时会重新规划路线，先前单独暂停的集团军也会恢复。手操部队保持原令。</p>
        {[1, 2, 3, 0].map(id => {
          const armies = f.armies.filter(a => (a.sector ?? 0) === id)
          if (!id && !armies.length) return null
          const plans = armies.filter(a => a.mode !== 'idle')
          const resume = plans.filter(a => a.paused)
          const count = armies.reduce((n, a) => n + a.members.length, 0)
          return (
            <section key={id} aria-label={names[id]}>
              <header>
                <strong>{names[id]}</strong>
                <span>{armies.length} 军 · {count} 支
                  {id > 0 && plans.length > 0 && <><br />保留手动接管 {plans.reduce((n, a) => n + (a.manual?.length ?? 0), 0)} 支</>}
                </span>
                {id > 0 && [true, false].map(paused => {
                  const affected = paused ? plans.filter(a => !a.paused) : resume
                  const expectedArmyIds = affected.map(a => a.id)
                  const action = paused ? '暂停' : '恢复'
                  const manual = affected.reduce((n, a) => n + (a.manual?.length ?? 0), 0)
                  const summary = affected.length
                    ? action + ' ' + affected.length + ' 军 · ' + affected.map(a => armyName(a.id)).join('、') +
                      ' · 保留手动接管 ' + manual + ' 支'
                    : plans.length ? '无可' + action + '的计划' : '本战区暂无计划'
                  return (
                    <button type="button" key={String(paused)}
                      aria-label={names[id] + action + '计划'} title={summary} aria-description={summary}
                      disabled={f.busy || !affected.length}
                      onClick={() => f.setSectorPaused(id, paused, expectedArmyIds)}>
                      {action} {affected.length} 军
                    </button>
                  )
                })}
              </header>
              {id > 0 && resume.length > 0 && (
                <p>恢复名单 · {resume.map((a, i) => (
                  <span key={a.id} style={{ display: 'inline-block' }}>{armyName(a.id)}{i + 1 < resume.length && '、'}</span>
                ))}</p>
              )}
              {f.sectorFailure?.sector === id && <p role="alert">{f.sectorFailure.message}</p>}
              {armies.map(a => (
                <div key={a.id} className="sector-army">
                  <button type="button" aria-pressed={a === f.active}
                    onClick={() => { f.selectArmy(a, true); close() }}>
                    <Crosshair size={13} />{armyName(a.id)} · {a.members.length} 支
                  </button>
                  <span>{formationStatus(a)}</span>
                  <select aria-label={armyName(a.id) + '改隶'} value={id} disabled={f.busy}
                    onChange={e => f.transferSector(a, Number(e.target.value))}>
                    {names.map((name, index) => <option key={index} value={index}>{name}</option>)}
                  </select>
                </div>
              ))}
            </section>
          )
        })}
      </div>
    </Modal>
  )
}

function UnitRoster({ f, army, close }: { f: Formation; army: Army; close: () => void }) {
  const [members, setMembers] = useState<string[]>([])
  const [disband, ask] = useState<string | null>(null)
  const roster = f.disbandKey(army)
  const changed = disband !== null && disband !== roster
  const units = f.group
  const checked = units.filter((u) => members.includes(u.id))
  return (
    <Modal title={armyName(army.id) + ' · 管理编制'} close={close}>
      <div className="roster-body">
        {disband ? (
          <>
            <p>
              解散{armyName(army.id)}后，所属 {units.length} 支部队独立行动，原计划和集团军将领将被解除。
            </p>
            <div>
              {changed && <span role="status">编制或命令已变化，请返回重新核对</span>}
              <button onClick={() => ask(null)}>返回</button>
              <button
                className="danger"
                disabled={changed || f.busy}
                {...f.controlButton(army, 'disband', () => {
                  if (changed) return
                  f.issue('disband')
                  close()
                })}
              >
                确认解散
              </button>
            </div>
          </>
        ) : (
          <>
            <p>勾选要移出的部队。要补充兵力，可先框选援军，再点集团军编号旁的「+」。</p>
            <section>
              {units.map((u) => (
                <button
                  key={u.id}
                  aria-pressed={members.includes(u.id)}
                  onClick={() =>
                    setMembers((last) =>
                      last.includes(u.id) ? last.filter((id) => id !== u.id) : [...last, u.id],
                    )
                  }
                >
                  <i>{members.includes(u.id) && <Check size={14} />}</i>
                  {u.name}
                  <small>
                    {kinds[u.kind]} · {u.hp}%
                  </small>
                </button>
              ))}
            </section>
            <div>
              <button className="danger" {...f.controlButton(army, 'disband', () => ask(roster))}>
                解散集团军
              </button>
              <button
                disabled={!checked.length || f.busy}
                onClick={() => {
                  if (checked.length === units.length) {
                    ask(roster)
                    return
                  }
                  f.issue('remove', { unitIds: checked.map((u) => u.id) })
                  close()
                }}
              >
                移出所选 {checked.length} 支
              </button>
            </div>
          </>
        )}
      </div>
    </Modal>
  )
}

function resultLine(a: Army) {
  if (a.mode === 'idle') return '点选进攻或固守，再点地图目标。也可拖画防线或进攻线。'
  if (a.paused) return '计划已暂停 · 保留图线，恢复后重新分配阵位'
  const assigned = Object.keys(a.targets ?? {}).length
  return (a.mode === 'attack' ? '进攻' : '固守') + ' · 已分配阵位 ' + assigned + ' 支' +
    (a.queue?.length ? ' · 后续 ' + a.queue.length + ' 阶段' : '')
}

function gapLabel(gap: DefenseGap) {
  return gap.kind + (gap.adjacentEnemy ? ' · 邻敌' : '')
}

function gapDescription(gap: DefenseGap, width: number) {
  const guard = gap.guard ? '（' + gap.guard + '）' : ''
  const assigned = gap.assigned ? ' · 本军目标已分配给' + gap.assigned +
    (gap.kind === '已分配未抵达' ? '，当前路线终点在此' : '，目标不代表正在行军') : ''
  return coords(gap.at, width) + ' · ' + gapLabel(gap) + guard + assigned
}

function ArmyOverview({ army, troops, state, f, gapAt, locateGap }: {
  f: Formation
  army: Army
  troops: Unit[]
  state: State
  gapAt?: number
  locateGap: (army: Army, at: number) => void
}) {
  const { focus } = f
  const [last, setLast] = useState<Record<string, string>>({})
  const { minute } = state
  const front = new Set(army.mode === 'defend' ? army.front : [])
  const { gaps, relief } = defensePatrol(state, army)
  // 复用缺口轮巡的实驻口径，同一格只计算一次。换段到位支数仍由阶段进度提供。
  const { holdable } = lineCoverage(state.cells, [...front])
  const current = gaps.find(gap => gap.at === gapAt)
  const reliefRows = current && relief.get(current.at)
  // 只核对当前缺口的落脚提示。占位时仍可能接近，单帧路线不能证明部队正在前进。
  const occupied = reliefRows?.length && !army.paused ? marchBlockers(state, army.side) : undefined
  const next = nextGap(gaps, gapAt)
  const gapHint = [
    '驻守按防线格数统计，换段进度另按到位部队支数统计。',
    '本军非溃退步骑兵未驻守的可通行防线格，友军代守仍计缺口。',
    '先看未分配或无人赴援的格子。只有当前路线终点与阵位一致且部队可行军，才算赴援。',
    '本部直射时停步。仅受炮击仍可沿原路线赴援。',
    '已排路线不代表正在前进。落脚格被占时仍可能接近，本段进度已满才标为等待落脚。',
    ...['未分配', '无人赴援', '已分配未抵达', '友军代守'].map(kind => kind + ' ' + gaps.filter(gap => gap.kind === kind).length + ' 格'),
    current && '上次定位 ' + gapDescription(current, state.width),
    next && '下次定位 ' + gapDescription(next, state.width),
    '只定位，不下令。',
  ].filter(Boolean).join('\n')
  const reserves = troops.filter(u => {
    const at = army.targets?.[u.id]
    return army.mode === 'defend' && !u.routed && u.kind !== 'artillery' &&
      !army.manual?.includes(u.id) && at !== undefined && !front.has(at)
  })
  // 保留防线外的预备队总数，按单位编号轮巡，避免换位后跳到错误的下一支。
  const ready = reserves.filter(u => army.targets?.[u.id] === u.at &&
    !u.fighting && !u.path?.length && (u.regroupUntil ?? 0) <= minute)
  const patrol = [...ready, ...reserves.filter(u => !ready.includes(u))]
  useLayoutEffect(() => {
    if ((army.paused || !patrol.length) && last.预备队) {
      setLast(current => ({ ...current, 预备队: '' }))
    }
  }, [army.paused, patrol.length, last.预备队])
  const previous = patrol.findIndex(u => u.id === last.预备队)
  const nextReserve = patrol[previous + 1] ?? patrol[0]
  const groups: Record<string, Unit[]> = {
    溃退: [], 交战: [], 重整: [], 行军: [], 到位: [], 待命: [], 校射: [], 侦察: [], 构筑: [], 固守: [],
  }
  // 每支部队只计一次，优先标出需要干预的状态。手动接管的部队仍计入全军。
  for (const u of troops) {
    let status = '待命'
    if (u.routed) status = '溃退'
    else if (u.fighting) status = '交战'
    else if (u.path?.length) status = '行军'
    else if ((u.regroupUntil ?? 0) > minute) status = '重整'
    else if (u.stance === 'barrage' || u.autoAim) status = '校射'
    else if (u.stance === 'scout') status = '侦察'
    else if (u.stance === 'dig') status = minute < (u.until ?? 0) ? '构筑' : '固守'
    else if (army.targets?.[u.id] === u.at && !army.manual?.includes(u.id)) status = '到位'
    groups[status].push(u)
  }
  return (
    <div className="army-overview" role="group" aria-label="全军态势">
      <button type="button" disabled={!f.group.length} title="查看本军当前成员分布 · C，按 Backspace 返回上个视角"
        onClick={() => {
          const positions = f.group.map(u => u.at)
          focus(positions[0], positions, army.id)
        }}>本军全览</button>
      {army.mode === 'defend' && <>
        <button type="button" disabled={!next} data-status="缺口" title={gapHint}
          onClick={() => next && locateGap(army, next.at)}>
          本军驻守 <b>{holdable - gaps.length}/{holdable}</b> 格 · 缺 <b>{gaps.length}</b>{next && ' ↗'}
          <span aria-live="polite" style={{ display: 'block' }}>{current
            ? coords(current.at, state.width) + ' ' + gapLabel(current)
            : next && '先看' + gapLabel(next)}</span>
        </button>
        {reliefRows?.map(({ unit, inbound, waiting }) => {
          const blocker = unit.path?.at(-1) === current?.at ? occupied?.get(unit) : undefined
          const label = blocker === 'enemy' ? '前方有敌'
            : waiting ? '赴援中·等待落脚' : !inbound ? '已分配未赴援'
            : blocker === 'friendly' ? '已排路线·落脚格被占' : '已排路线'
          const detail = blocker === 'enemy' ? ' · 下一格或借道出口有目视敌军'
            : waiting ? ' · 本段行军进度已满，尚未落脚' : ''
          return (
            <button type="button" data-status="接防" key={unit.id}
              title={'定位' + unit.name + ' · 现驻 ' + coords(unit.at, state.width) + detail + ' · 只定位，不下令'}
              onClick={() => focus(unit.at)}>
              {label} · {unit.name} ↗
            </button>
          )
        })}
        <button type="button" data-status="预备队" disabled={!reserves.length}
          title={'防线外自动指挥的步骑兵。就绪指已到阵位、未交战、未在重整且无行军路线。就绪不代表满编或补给充足。' +
            (nextReserve ? '优先定位就绪部队，下次定位' + nextReserve.name + '，不下令。' : '')}
          onClick={() => {
            focus(nextReserve.at)
            setLast({ ...last, 预备队: nextReserve.id })
          }}>预备队 <b>{reserves.length}</b> · 就绪 <b>{ready.length}</b> ↗</button>
      </>}
      {f.armies.map(other => {
        if (other.id === army.id || other.mode !== 'defend') return null
        const gaps = defenseGaps(state, other)
        if (!gaps.length) return null
        return <button key={other.id} className="other-gap" disabled={f.busy || f.box}
          aria-label={'定位' + armyName(other.id) + '防线缺口'}
          title={armyName(other.id) + ' · 切换并定位首个缺口 ' + gapDescription(gaps[0], state.width)}
          onClick={() => locateGap(other, gaps[0].at)}>
          {other.id}军缺口 {gaps.length} ↗
        </button>
      })}
      {Object.entries(groups).map(([label, members]) => {
        if (!members.length) return null
        const index = members.findIndex((u) => u.id === last[label])
        const next = members[(index + 1) % members.length]
        return (
          <button key={label} type="button" data-status={label}
            title={'定位' + next.name + ' · 再点切换下一支'}
            aria-label={'定位' + label + '部队，共 ' + members.length + ' 支'}
            onClick={() => {
              focus(next.at)
              setLast({ ...last, [label]: next.id })
            }}>
            {label} <b>{members.length}</b> ↗
          </button>
        )
      })}
    </div>
  )
}

function stageReason(f: Formation, state: State): [string, string] | undefined {
  const p = f.active?.progress
  if (!p || p.reason === 'paused') return
  switch (p.reason) {
    case 'ready': return ['待检查', '已站稳，距下次检查 ' + (5 - state.minute % 5) + ' 分钟']
    case 'assembly': return ['待集结', '等待主力集结']
    case 'anchor': return ['待站稳', '等待前锋站稳']
    case 'objective': return ['待占领', '待占领']
    case 'contact': return ['交战中', '仍在交战']
  }
  const line = f.group.filter(u => u.kind !== 'artillery')
  if (!line.length) return f.group.length ? ['仅炮兵', '仅有炮兵，需编入步骑兵或手动切换'] : ['无部队', '本军暂无部队']
  // 与引擎换线条件一致，交战和行军只影响到位数，不排除可用兵力。
  const available = line.filter(u => !u.routed && u.stance !== 'withdraw' && (u.regroupUntil ?? 0) <= state.minute)
  if (available.length && available.every(u => f.active?.manual?.includes(u.id))) {
    return ['待归队', '可用步骑兵均已手动接管，点「全军归队」']
  }
  if (!available.length) {
    const reasons = [
      line.some(u => u.routed) && '溃退',
      line.some(u => (u.regroupUntil ?? 0) > state.minute) && '重整',
      line.some(u => u.stance === 'withdraw') && '撤离',
    ].filter(Boolean)
    return [reasons.length === 1 ? reasons[0] + '中' : '缺兵力', '步骑兵正在' + reasons.join('、') + '，暂不能自动换线']
  }
  return ['缺步骑', '没有可用步骑兵，可手动切换']
}

function StageStatus({ f, state, note }: { f: Formation; state: State; note: string }) {
  const p = f.active?.progress
  const reason = stageReason(f, state)?.[1]
  if (!p || !reason) return <span>{note}</span>
  const at = p.at
  const detail = note + '。每 5 分钟检查一次。守住沿线据点、脱离交战，前锋站稳且过半可用步骑兵到位后换线。'
  return (
    <span className="stage-status" title={reason + '。' + detail}>
      {p.reason !== 'unavailable' && (
        <>
          到位 {p.ready} 支，需 {p.need} 支 ·{' '}
        </>
      )}
      {reason}
      {at != null && (
        <button type="button" title="定位当前阻碍" onClick={() => f.focus(at, [at])}>
          {state.cells[at].name || coords(at, state.width)} ↗
        </button>
      )}
    </span>
  )
}


export function FormationDock({ f, state, planning, detailsOpen, onDetailsOpenChange }: {
  f: Formation
  state: State
  planning: boolean
  detailsOpen: boolean
  onDetailsOpenChange: (open: boolean) => void
}) {
  const a = f.active
  // 切换集团军会重建态势栏，保留刚定位过的缺口，避免下一次点击重复首格。
  const [gapVisit, setGapVisit] = useState<{ armyId: number; at: number }>()
  function locateGap(army: Army, at: number) {
    if (army.id !== a?.id) f.selectArmy(army)
    setGapVisit({ armyId: army.id, at })
    f.focus(at)
  }
  const [manage, setManage] = useState(false)
  const [editing, setEditing] = useState<{ armyId: number; baseLine: number[] } | null>(null)
  const troops = f.own.filter((u) => f.ids.includes(u.id))
  const shown = troops.reduce((n, u) => n + u.hp, 0)
  const average = Math.round(shown / troops.length)
  const order = drawingName(f)
  const plan = !!a && a.mode !== 'idle'
  const manual = a?.manual?.length ?? 0
  const pauseHint = plan && !a?.paused
    ? '暂停本军会清空自动和手操行军路线、续站及本段进度。撤离继续，图线和后续阶段保留。战区暂停会保留手操行军。'
    : undefined
  const manualMarch = a?.manual?.some(id => troops.some(u => u.id === id && u.path?.length &&
    !u.routed && u.stance !== 'withdraw' && (u.regroupUntil ?? 0) <= state.minute))
  const brief = !detailsOpen && !planning && !f.drawing && !f.busy ? stageReason(f, state) : undefined
  const different = troops.filter((u) => !!f.owner(u.id)).length
  const note = planning
    ? '点地图旗标换目标，确认后下达军令。右键或 Esc 撤销预案。'
    : f.drawing
      ? f.appending
        ? '点一格或拖画' + order + '，排在当前任务之后。右键或 Esc 取消。'
        : a
          ? '点一格下令，拖动可画线。' + (plan ? '替换原计划，Shift 追加。' : '') + '右键或 Esc 取消。'
          : '在地图上按住左键拖画' + order + '，松开执行。右键或 Esc 取消。'
      : f.busy
        ? '正在同步军令…'
        : a
          ? resultLine(a)
          : !f.available
            ? '集团军已满，点集团军编号旁的「+」编入现有集团军。'
            : different
              ? '选中部队中有 ' + different + ' 支已有编制。新建或画线将把它们转入新军。'
              : '分散行军不编组。右键点格布防，自动建军。'
  return (
    <section className="formation-dock" data-compact={!!a && !detailsOpen} style={a ? accent(a.id) : {}}>
      {a && <button className="formation-toggle" aria-expanded={detailsOpen}
        aria-label={detailsOpen ? '收起' : '详情'} aria-description={brief?.[1]}
        title={brief && brief[1] + ' · 点击展开详情'}
        onClick={() => onDetailsOpenChange(!detailsOpen)}>
        {brief && <small>{brief[0]}</small>}
        {detailsOpen ? '收起' : '详情'}
      </button>}
      <div className="formation-summary">
        <div className="formation-head">
          {a ? <ArmyBadge army={a} /> : <Users size={20} />}
          <h3>{a ? armyName(a.id) + ' · ' + troops.length + ' 支' : '选中 ' + troops.length + ' 支部队'}</h3>
          <small>{a ? formationStatus(a) : '待编组'}</small>
          <button title="取消选中 · Esc" aria-label="取消选中" onClick={() => f.selectSingle()}>
            <X size={16} />
          </button>
        </div>
        {a && detailsOpen && (
          <div className="army-affiliation">
            <span>{a.sector ? f.labels[a.sector - 1] : '未分配战区'} · {armyName(a.id)} · <bdi>{officersFor(state)[a.side][a.general - 1]?.name ?? '未任命将领'}</bdi></span>
            <small>战区分组不改变同方指挥权限。</small>
          </div>
        )}
        <div className="formation-stats">
          {(['infantry', 'cavalry', 'artillery'] as const).map((k) => (
            <span key={k}>
              {kinds[k]} <b>{troops.filter((u) => u.kind === k).length}</b>
            </span>
          ))}
          <span>
            兵力 <b>{average}%</b>
          </span>
          {f.landRules && (
            <span>
              组织{' '}
              <b>{100 - Math.round(troops.reduce((v, u) => v + (u.disruption ?? 0), 0) / troops.length)}</b>
            </span>
          )}
        </div>
        {a && (
          <div className="command-staff">
            <ArmyOfficer army={a} state={state} appoint={(general) => f.issue('appoint', { general })} />
            <button aria-label="管理编制" onClick={() => setManage(true)}>
              <ListChecks size={14} />
              管理编制
            </button>
            {detailsOpen && a.mode === 'defend' && !!a.front?.length && (
              <button type="button" className="edit-front-open" disabled={planning || !!f.drawing || f.box || f.busy}
                onClick={() => setEditing({ armyId: a.id, baseLine: [...a.front!] })}>调整防线</button>
            )}
          </div>
        )}
      </div>
      <div className="formation-actions">
        <div className="formation-keys">
          {!a && troops.length >= 2 && <BatchStops march f={f} state={state} disabled={planning || !!f.drawing || f.box} />}
          {!a && troops.length >= 2 && <BatchStops f={f} state={state} disabled={planning || !!f.drawing || f.box} />}
          {!a && (
            <button
              disabled={!f.available || f.busy}
              key={f.selectionKey}
              className="assemble"
              onClick={f.form}
              aria-label="创建集团军"
            >
              <Plus />
              创建集团军<kbd>G</kbd>
            </button>
          )}
          <button
            aria-label="防线"
            className={a ? 'point-defend' : undefined}
            aria-pressed={f.drawing === 'defend'}
            disabled={!f.canIssue || f.busy}
            title="点选固守或拖画防线 · F，追加防线 · Shift + F"
            onClick={(e) => f.line('defend', e.shiftKey || f.appending)}
          >
            <Shield />
            {a ? '点选固守' : '防线'}<kbd>F</kbd>
          </button>
          <button
            aria-label="进攻线"
            className={a ? 'point-attack' : undefined}
            aria-pressed={f.drawing === 'attack'}
            disabled={!f.canIssue || f.busy}
            title="点选进攻或拖画进攻线 · A，追加进攻线 · Shift + A"
            onClick={(e) => f.line('attack', e.shiftKey || f.appending)}
          >
            <ArrowUpRight />
            {a ? '点选进攻' : '进攻线'}<kbd>A</kbd>
          </button>
          {a && (
            <button disabled={!plan || f.busy} title={pauseHint ? 'S · ' + pauseHint : 'S'}
              aria-label={pauseHint ? '暂停计划' : undefined} aria-description={pauseHint}
              {...f.controlButton(a, a.paused ? 'resume' : 'pause', () => f.issue(a.paused ? 'resume' : 'pause'))}>
              {a.paused ? <Play /> : <CirclePause />}
              {a.paused ? (manual ? '恢复并全军归队' : '恢复计划') : pauseHint ? (
                <span style={{ display: 'grid', lineHeight: 1.15 }}>暂停计划
                  <small style={{ color: '#ffdb98', fontSize: 11 }}>{manualMarch ? '清手操路线及续站' : '清路线及进度'}</small>
                </span>
              ) : '暂停计划'}
            </button>
          )}
          {a && (
            <button
              className="erase-plan"
              disabled={!plan || f.busy}
              aria-label="清除计划"
              title="清除计划并停止行军"
              {...f.controlButton(a, 'clear', () => f.issue('clear'))}
            >
              <Trash2 />
            </button>
          )}
        </div>
        {!planning && !f.drawing && <OperationsBar f={f} state={state} />}
        {a && !planning && !f.drawing && (
          <ArmyOverview key={a.id} army={a} troops={troops} state={state} f={f}
            gapAt={gapVisit?.armyId === a.id ? gapVisit.at : undefined} locateGap={locateGap} />
        )}
        <div role="status" className="plan-note">
          {planning || f.drawing || f.busy ? (
            <span>{note}</span>
          ) : (
            <StageStatus f={f} state={state} note={note} />
          )}
          {f.drawing ? (
            <button onClick={f.cancel}>取消</button>
          ) : a && !a.paused && manual > 0 ? (
            <button disabled={f.busy} {...f.controlButton(a, 'resume', () => f.issue('resume'))}>全军归队 {manual}</button>
          ) : null}
        </div>
      </div>
      {manage && a && <UnitRoster key={a.id} army={a} f={f} close={() => setManage(false)} />}
      {editing && a && editing.armyId === a.id && (
        <FrontEditor army={a} state={state} baseLine={editing.baseLine} close={() => setEditing(null)}
          busy={f.busy || planning || !!f.drawing || f.box}
          submit={line => f.issue('edit-front', { baseLine: editing.baseLine, line })} />
      )}
    </section>
  )
}

function drawingName(f: Formation) {
  return f.drawing === 'attack' ? '进攻线' : '防线'
}

export function DrawBanner({ f }: { f: Formation }) {
  if (!f.drawing && !f.box) return null
  return (
    <div className="draw-banner" role="status">
      {f.drawing ? <Flag size={15} /> : <MousePointer2 size={15} />}
      {f.drawing
        ? f.active
          ? armyName(f.active.id) + ' · ' + f.ids.length + ' 支 · ' +
            (f.appending ? '追加' : '') + (f.drawing === 'attack' ? '进攻' : '固守') + ' · 点目标或拖画'
          : '拖画' + drawingName(f) + ' · 松开执行'
        : '拖动框选己方部队'}
      <button aria-label="取消绘制" onClick={f.cancel}>
        Esc <X size={13} />
      </button>
    </div>
  )
}
