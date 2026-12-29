import { useEffect, useState } from 'react'
import {
  ArrowUpRight,
  Check,
  ChevronRight,
  Compass,
  Crosshair,
  Flag,
  Shield,
  Swords,
  Users,
} from 'lucide-react'
import { coords } from './common'
import { officersFor } from './Staff'
import { OrganizeButton } from './OrganizeButton'
import { ArmyBadge } from './FormationDock'
import { armyName, formationStatus, type Formation } from './formation'
import { missionGoals, missionLine } from './map/mission'
import { defenseEstimate } from './map/defenseEstimate'
import { distance } from './map/observation'
import type { Army, LineMode, State, FieldOrders } from './types'
import './desk.css'

const patterns = { focus: '集中', balanced: '均衡', wide: '展开' }
type Style = keyof typeof patterns
type Draft = NonNullable<FieldOrders['proposal']> & { style: Style; before: string; choices: number[] }
type Focus = (at: number, overview?: number[]) => void
function signature(a: Army) {
  return JSON.stringify([a.members, a.mode, a.paused, a.front, a.offensive, a.manual, a.queue])
}
export function useMission(s: State, f: Formation, shown: boolean, focus: Focus, notify: (s: string) => void) {
  const [pending, setPending] = useState<Draft>()
  const a = f.active
  const available = shown && !s.winner && !f.drawing && !f.box
  const changed = a && pending && pending.armyId === a.id && pending.before !== signature(a)
  const draft = available && a && a.id === pending?.armyId && !changed ? pending : undefined
  const label = (at: number) => {
    const c = s.cells[at]
    return (c.name || '据点 ' + coords(at, s.width)) +
      (s.victoryTarget && c.objective ? ' · ' + (c.vp || 1) + ' 分' + (c.hq ? ' ★' : '') : '')
  }
  const cancel = () => setPending(undefined)
  // 预案只在本机保存，编制或军令发生变化时作废，避免覆盖队友刚下达的指令。
  useEffect(() => {
    if (pending && !draft) {
      cancel()
      if (changed && available) notify('编制或军令已更新，请重新拟定')
    }
  }, [pending, draft, changed, available])
  function propose(
    mode: LineMode,
    target?: number,
    style: Style = draft?.style ?? 'balanced',
    append = !!draft?.append,
  ) {
    if (!available || !a || f.busy) return
    if (append && f.queued >= 3) {
      notify('已排满四个阶段，按 Ctrl + Z 撤回末段')
      return
    }
    const last = a.queue?.at(-1)?.line ?? (a.mode === 'attack' ? a.offensive : a.front)
    const basis = append && last ? { ...a, front: last } : a
    const choices = missionGoals(s, basis, mode)
    if (append && last) {
      const occupied = new Set([
        ...(a.front ?? []),
        ...(a.offensive ?? []),
        ...(a.queue ?? []).flatMap((stage) => stage.line),
      ])
      choices.sort((i, j) => Number(occupied.has(i)) - Number(occupied.has(j)))
    }
    const goals = target === undefined ? choices : [target]
    for (const at of goals) {
      const line = missionLine(s, basis, at, mode, style)
      if (!line.length) continue
      setPending({ armyId: a.id, mode, style, line, target: at, before: signature(a), choices, append })
      focus(at, [...line, ...(append && last ? last : f.group.map((u) => u.at))])
      return
    }
    notify('当前无法抵达该目标，请选择其他据点')
  }
  function handleCell(at: number, right: boolean) {
    if (!available || !a) return false
    if (draft && right) {
      cancel()
      return true
    }
    if (!right && s.cells[at].objective) {
      propose(draft?.mode ?? (s.cells[at].owner === a.side ? 'defend' : 'attack'), at)
      return true
    }
    if (draft) {
      notify('点选带旗标的据点更换目标，按 Esc 退出预案')
      return true
    }
    return false
  }
  function execute() {
    if (!draft || !a || f.busy) return
    f.issue(draft.append ? `queue-${draft.mode}` : draft.mode, { line: draft.line })
    cancel()
  }
  return { draft, label, cancel, propose, execute, handleCell }
}

type Model = ReturnType<typeof useMission>
function goalText(a: Army, s: State, hq: Model) {
  const line = a.mode === 'attack' ? a.offensive : a.front
  const objective = line?.find((at) => s.cells[at].objective)
  return formationStatus(a) + (objective !== undefined ? ' · ' + hq.label(objective) : '')
}
export function CommandDesk({
  hq,
  f,
  state: s,
  focus,
  exit,
}: {
  hq: Model
  f: Formation
  state: State
  focus: Focus
  exit: () => void
}) {
  const a = f.active
  const d = hq.draft
  const list = d?.choices ?? []
  const manual = a?.manual?.length ?? 0
  const estimate = a && d?.mode === 'defend' ? defenseEstimate(s, a, d.line, !!d.append) : null
  const infantry = f.group.filter((u) => u.kind !== 'artillery').length
  const held = f.group.filter((u) => u.cutOff).length
  const cell = d ? s.cells[d.target] : null
  const officers = officersFor(s)
  return (
    <div className="command-desk">
      <div className="desk-title">
        <Compass size={18} />
        <h3>将军模式</h3>
        <small>{f.armies.length} / 8 军</small>
      </div>
      {!f.armies.length && (
        <div className="desk-start">
          <h4>先编组，再定主攻方向</h4>
          <p>选择集团军，点地图上的据点。参谋会拟定阵线，等你下令。</p>
          {f.canOrganize && (
            <OrganizeButton f={f} className="desk-primary">
              <Users size={16} />
              一键分区建军
            </OrganizeButton>
          )}
          <p>
            {f.canOrganize
                ? f.sectors.map((n, i) => f.labels[i] + ' ' + n).join('　')
              : '左键框选部队，按 G 编组。'}
          </p>
        </div>
      )}
      {!!f.armies.length && (
        <div className="desk-roster" aria-label="各军战况">
          {f.armies.map((item) => {
            const troops = f.own.filter((u) => item.members.includes(u.id))
            const battles = troops.filter((u) => u.fighting).length
            const ready = troops.filter((u) => item.targets?.[u.id] === u.at).length
            return (
              <button
                key={item.id}
                aria-label={'指挥' + armyName(item.id)}
                aria-pressed={item === a}
                onClick={() => {
                  hq.cancel()
                  f.selectArmy(item, true)
                }}
              >
                <ArmyBadge army={item} />
                <span>
                  <strong>{armyName(item.id)}</strong>
                  <small>
                    {officers[item.side][item.general - 1]?.name ?? '将领空缺'} · {troops.length} 支
                  </small>
                </span>
                <span className="desk-outcome">
                  <b>{goalText(item, s, hq)}</b>
                  <small data-danger={!!battles}>
                    {battles ? battles + ' 支交战' : item.mode === 'idle' ? '未下令' : ready + ' 支到位'}
                  </small>
                </span>
                <ChevronRight size={12} />
              </button>
            )
          })}
        </div>
      )}
      {!a && f.armies.length > 0 && <p>点上方军名或按编号选择集团军。</p>}
      {!a && f.ids.length > 0 && f.available && (
        <button className="desk-primary" onClick={f.form} disabled={f.busy}>
          将所选 {f.ids.length} 支编成新军
        </button>
      )}
      {a && !s.winner && (
        <>
          <div className="desk-label">
            <b>{armyName(a.id)}</b>
            {d && a.mode !== 'idle' && f.landRules ? (
              <button
                className="desk-append"
                type="button"
                aria-label="排在当前计划之后"
                aria-pressed={!!d.append}
                disabled={f.queued >= 3}
                title="保留当前任务，将这条军令排在最后"
                onClick={() => hq.propose(d.mode, d.target, d.style, !d.append)}
              >
                {d.append ? '✓ 第' + (2 + f.queued) + '阶段' : f.queued >= 3 ? '已排满' : '＋ 排在后面'}
              </button>
            ) : (
              <span>{d ? '拟定军令' : '作战任务'}</span>
            )}
          </div>
          <div className="desk-modes">
            <button
              aria-pressed={d?.mode === 'attack'}
              onClick={(e) =>
                hq.propose(
                  'attack',
                  undefined,
                  d?.style,
                  !!d?.append || (e.shiftKey && f.landRules && a.mode !== 'idle'),
                )
              }
              disabled={f.busy || !!f.drawing || f.box}
            >
              <Swords size={15} />
              主攻
            </button>
            <button
              aria-pressed={d?.mode === 'defend'}
              onClick={(e) =>
                hq.propose(
                  'defend',
                  undefined,
                  d?.style,
                  !!d?.append || (e.shiftKey && f.landRules && a.mode !== 'idle'),
                )
              }
              disabled={f.busy || !!f.drawing || f.box}
            >
              <Shield size={15} />
              固守
            </button>
          </div>
          {d && cell ? (
            <div className="desk-plan">
              <div className="desk-target">
                <Flag size={14} />
                <select
                  aria-label="目标据点"
                  value={d.target}
                  onChange={(e) => hq.propose(d.mode, Number(e.target.value))}
                >
                  {list.map((at) => (
                    <option key={at} value={at}>
                      {hq.label(at)} ·{' '}
                      {s.cells[at].owner === a.side ? '己方' : s.cells[at].owner ? '敌方' : '中立'}
                    </option>
                  ))}
                </select>
                <button aria-label="定位目标据点" title="定位目标据点" onClick={() => focus(d.target)}>
                  <Crosshair size={16} />
                </button>
              </div>
              <div className="desk-pattern">
                {(Object.keys(patterns) as Style[]).map((style) => (
                  <button
                    key={style}
                    aria-pressed={d.style === style}
                    onClick={() => hq.propose(d.mode, d.target, style)}
                  >
                    {patterns[style]}
                  </button>
                ))}
              </div>
              {estimate ? (
                <section className="desk-defense" aria-label="固守覆盖估算">
                  <div>
                    <span>可通行正面<b>{estimate.front} 格</b></span>
                    <span>可填线步骑<b>{estimate.ready} 支</b></span>
                    <span data-gap={estimate.gap > 0}>理论缺口<b>{estimate.gap} 格</b></span>
                  </div>
                  <small>沿线友军占 {estimate.occupied} 格，不抵扣缺口。按每格一支估算，未核实可达性。</small>
                  {estimate.busy > 0 && <small>交战、撤离或重整中的 {estimate.busy} 支步骑暂不计入。</small>}
                  {estimate.manualTroops > 0 && <small>手动步骑 {estimate.manualTroops} 支{d.append ? '保持手动，不计入。' : '下令后归队，已计入。'}</small>}
                </section>
              ) : <div className="desk-readback">
                <b>{d.line.length === 1 ? '单点集结' : d.line.length + ' 格正面'}</b>
                <span>最近 {Math.min(...f.group.map((u) => distance(u.at, d.target, s.width)))} 格</span>
                <span>{s.visible?.[d.target] ? '目视中' : '视野外'}</span>
              </div>}
              <p>
                {d.mode === 'attack' ? '步骑兵向目标推进，炮兵在后方支援。' : '炮兵、溃退部队不计入填线。'}
                {!infantry ? '本军只有炮兵，缺少占点部队。' : ''}
                {d.append ? '排在现有阶段之后，保留手动接管。' : a.mode !== 'idle' ? '立即替换当前任务，清空后续阶段。' : ''}
                {manual && !d.append && manual !== estimate?.manualTroops ? '将召回 ' + manual + ' 支手动部队。' : ''}
                {held ? held + ' 支断供。' : ''}
              </p>
              <div className="desk-sign">
                <button onClick={hq.cancel}>撤销</button>
                <button className="desk-primary" disabled={f.busy} onClick={hq.execute}>
                  <Check size={16} />
                  {d.append ? '追加军令' : '下达军令'}
                </button>
              </div>
            </div>
          ) : (
            <p>
              {f.drawing || f.box
                ? '结束绘制或框选后即可拟定任务。'
                : '点任务推荐据点，也能直接点地图上的旗标。金色虚线是预案，确认后才执行。'}
            </p>
          )}
        </>
      )}
      <button className="desk-return" onClick={exit}>
        返回部队列表 <ArrowUpRight size={13} />
      </button>
    </div>
  )
}
