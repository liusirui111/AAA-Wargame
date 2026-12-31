import { Fragment } from 'react'
import { ArrowRight, Plus, Undo2 } from 'lucide-react'
import { coords } from './common'
import type { Formation } from './formation'
import type { ArmyStage, State } from './types'
import './operations.css'

const tactics = [
  ['careful', '稳进', '常规火力 85%，开火消耗 1 组织，节约补给'],
  ['balanced', '均衡', '常规火力 100%，开火消耗 3 组织'],
  ['assault', '强攻', '常规火力 120%，开火消耗 6 组织，多用 2 点补给'],
] as const

export function OperationsBar({ f, state }: { f: Formation; state: State }) {
  const a = f.active
  if (!f.landRules || !a) return null
  const mode = a.mode
  const line = mode === 'defend' ? a.front : a.offensive
  const stages: ArmyStage[] = mode !== 'idle' && line ? [{ mode, line }, ...(a.queue ?? [])] : []
  const last = stages.at(-1)
  const append = stages.length < 4 && !state.winner
  const paused = a.paused || a.progress?.reason === 'paused'
  const planKey = JSON.stringify([f.disbandKey(a), paused, stages])
  const stageHint = !f.queued || state.winner ? '' : paused
    ? '计划已暂停，先恢复计划才能进入下一阶段'
    : a.progress?.reason === 'ready'
      ? '当前已站稳，再过 ' + (5 - state.minute % 5) + ' 战场分钟复核，仍满足条件才自动换线'
      : ''
  return (
    <div className="operation-row">
      <div className="battle-posture" role="group" aria-label="集团军战法">
        {tactics.map(([key, n, hint]) => (
          <button
            key={key}
            type="button"
            title={hint}
            aria-label={n + '战法'}
            aria-pressed={(a.doctrine ?? 'balanced') === key}
            disabled={f.busy}
            onClick={() => f.issue(`doctrine-${key}`)}
          >
            {n}
          </button>
        ))}
      </div>
      {stages.length > 0 ? (
        <div className="order-stages" aria-label="作战阶段">
          {stages.map(({ mode, line }, i) => {
            const goal = line.find((at) => state.cells[at].objective) ?? line[Math.floor(line.length / 2)]
            const name = state.cells[goal].name || coords(goal, state.width)
            const description = '第' + (i + 1) + '阶段 · ' + (mode === 'attack' ? '进攻' : '固守') + ' ' + name
            return (
              <button
                key={i}
                className={'order-stage ' + mode}
                title={description + (i === 0 && stageHint ? ' · ' + stageHint : '') + ' · 点击定位'}
                aria-description={i === 0 && stageHint || undefined}
                aria-label={description}
                aria-current={i === 0 ? 'step' : undefined}
                onClick={() => f.focus(goal, line)}
              >
                <b>{i + 1}</b>
                {mode === 'attack' ? '攻' : '守'}
              </button>
            )
          })}
          {append && last?.mode === 'attack' && (
            <button
              key={'hold-' + planKey}
              type="button"
              className="hold-stage"
              disabled={f.busy || f.box}
              title={'在第' + stages.length + '阶段站稳后，沿该进攻线转入防守。保留手操，可撤回末段。' +
                (paused ? '恢复计划后执行。' : '')}
              onClick={() => f.issue('queue-defend', { line: [...last.line] })}
            >
              攻后转守
            </button>
          )}
          {append && (
            <button
              key={'attack-' + planKey}
              className="push-stage"
              disabled={f.busy || f.box}
              title="在末段之后追加进攻，点目标或拖画 · Shift + A，追加防线 · Shift + F"
              aria-label="追加阶段"
              onClick={() => f.line('attack', true)}
            >
              <Plus size={13} />
              <span>续攻</span>
            </button>
          )}
          {f.queued > 0 && (
            // 按下后若换军、同号重建或作战阶段改变，卸载旧按钮，松手不能借用新计划。
            <Fragment key={planKey}>
              <button
                className="pop-stage"
                title="撤回末段 · Ctrl + Z"
                aria-label="撤回末段"
                disabled={f.busy}
                onClick={() => f.issue('undo-stage')}
              >
                <Undo2 size={14} />
                <span>撤末</span>
              </button>
              <button
                className="skip-stage"
                title={paused ? '先恢复计划才能进入下一阶段' : '提前进入下一阶段 · Shift + Enter'}
                aria-label="提前进入下一阶段"
                aria-description={stageHint || undefined}
                disabled={a.paused || f.busy}
                onClick={() => f.issue('next-stage')}
              >
                <span className={paused ? 'stage-paused' : undefined}>{paused ? '已暂停' : '提前执行'}</span>
                <ArrowRight size={14} />
              </button>
            </Fragment>
          )}
        </div>
      ) : (
        <small>
          {a.doctrine === 'assault'
            ? '火力增强 · 消耗加快'
            : a.doctrine === 'careful'
              ? '保留组织 · 节约补给'
              : '选战法，再画第一条线'}
        </small>
      )}
    </div>
  )
}
