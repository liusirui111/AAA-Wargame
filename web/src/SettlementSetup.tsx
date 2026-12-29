import { useEffect, useId, useState } from 'react'
import { ChevronDown, Flag, Hourglass, LockKeyhole, Shield } from 'lucide-react'
import type { Scenario, Settlement } from './types'
import './settlement-setup.css'

export type { Settlement } from './types'
type RuleKey = keyof Settlement
type RuleDraft = { mode: 'default' | 'custom' | 'off'; value: string }
export type SettlementDraft = Record<RuleKey, RuleDraft>
type DraftResult =
  | { valid: true; settlement?: Settlement }
  | { valid: false; errors: Partial<Record<RuleKey, string>> }

export type RoomSettlementPreview = {
  scenarioName: string
  victoryTarget?: number
  settlement: Required<Settlement>
  hasHeadquarters: boolean
}

const ruleKeys: RuleKey[] = ['scoreTarget', 'timeLimit', 'holdMinutes']
const timePresets = [60, 120, 240]
const ruleCopy = {
  scoreTarget: { title: '获胜分数线', unit: '分', icon: Flag },
  timeLimit: { title: '整局时限', unit: '分钟', icon: Hourglass },
  holdMinutes: { title: '过半连续守时', unit: '分钟', icon: Shield },
}

function defaults(victoryTarget = 0): Required<Settlement> {
  const weighted = victoryTarget > 0
  return { scoreTarget: weighted ? victoryTarget : 0, timeLimit: 0, holdMinutes: weighted ? 0 : 120 }
}

function applicableRules(victoryTarget = 0) {
  return victoryTarget > 0 ? ruleKeys.slice(0, 2) : ruleKeys
}

export function createSettlementDraft(): SettlementDraft {
  return {
    scoreTarget: { mode: 'default', value: '' },
    timeLimit: { mode: 'default', value: '' },
    holdMinutes: { mode: 'default', value: '' },
  }
}

function scoreRange(scenario: Scenario) {
  const weighted = (scenario.victoryTarget ?? 0) > 0
  const occupants = new Map(scenario.units.map((unit) => [unit.at, unit.side]))
  const opening = { blue: 0, red: 0 }
  let total = 0
  scenario.cells.forEach((cell, at) => {
    if (!cell.objective) return
    const points = weighted && cell.vp ? cell.vp : 1
    const owner = occupants.get(at) ?? cell.owner
    total += points
    if (owner) opening[owner] += points
  })
  return { min: Math.max(Math.floor(total / 2), opening.blue, opening.red) + 1, max: total }
}

function resolveDraft(scenario: Scenario, draft: SettlementDraft, range: ReturnType<typeof scoreRange>): DraftResult {
  const original = defaults(scenario.victoryTarget)
  const settlement: Settlement = {}
  const errors: Partial<Record<RuleKey, string>> = {}
  for (const rule of applicableRules(scenario.victoryTarget)) {
    const field = draft[rule]
    if (field.mode === 'default') continue
    if (field.mode === 'off') {
      if (original[rule] !== 0) settlement[rule] = 0
      continue
    }
    const raw = field.value.trim()
    const value = Number(raw)
    if (!/^[0-9]+$/.test(raw) || !Number.isSafeInteger(value) || value <= 0) {
      errors[rule] = '请输入正整数。关闭条件请选「' + ruleValue(rule, 0) + '」。'
    } else if (rule === 'scoreTarget' && (value < range.min || value > range.max)) {
      errors[rule] = range.min > range.max
        ? '开局已有一方占满据点，无法设置分数线。'
        : '分数线须为 ' + range.min + '–' + range.max + ' 分，并超过开局双方控制分。'
    } else if (value !== original[rule]) {
      settlement[rule] = value
    }
  }
  if (Object.keys(errors).length) return { valid: false, errors }
  return { valid: true, settlement: Object.keys(settlement).length ? settlement : undefined }
}

export function resolveSettlementDraft(scenario: Scenario, draft: SettlementDraft): DraftResult {
  return resolveDraft(scenario, draft, scoreRange(scenario))
}

function duration(minutes: number) {
  if (minutes < 60) return minutes + ' 分钟'
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return hours + ' 小时' + (rest ? ' ' + rest + ' 分钟' : '') + '（' + minutes + ' 分钟）'
}

function ruleValue(rule: RuleKey, value: number) {
  if (value === 0) return rule === 'timeLimit' ? '不限时' : '关闭'
  return rule === 'scoreTarget' ? value + ' 分' : duration(value)
}

export function SettlementSetup({
  scenario,
  draft,
  onChange,
  disabled = false,
}: {
  scenario: Scenario
  draft: SettlementDraft
  onChange: (next: SettlementDraft) => void
  disabled?: boolean
}) {
  const id = useId()
  const range = scoreRange(scenario)
  const result = resolveDraft(scenario, draft, range)
  const original = defaults(scenario.victoryTarget)
  const rules = applicableRules(scenario.victoryTarget)
  return (
    <details className="settlement-setup">
      <summary>
        <Flag size={16} aria-hidden="true" />
        <span>
          <strong>结算规则</strong>
          <small>{rules.some((key) => draft[key].mode !== 'default') ? '自选规则' : '使用剧本默认'}</small>
        </span>
        <ChevronDown className="settlement-chevron" size={16} aria-hidden="true" />
      </summary>
      <fieldset disabled={disabled} aria-label="开局结算规则">
        {rules.map((rule) => {
          const { title, unit, icon: Icon } = ruleCopy[rule]
          const field = draft[rule]
          const error = result.valid ? undefined : result.errors[rule]
          const hint = rule === 'scoreTarget'
            ? range.min <= range.max
              ? '全图 ' + range.max + ' 分，可设 ' + range.min + '–' + range.max + ' 分。按当分钟占点结束后的控制分判定。'
              : '本图开局没有可用分数线。'
            : rule === 'timeLimit'
              ? '启用后从开局计时，暂停不计时。到时若仍未分胜负，控制分高者胜，同分平局。'
              : '启用后按据点数量判定。控制过半才计时，失去过半就清零，暂停不计时。'
          const fieldId = id + '-' + rule
          const current = Number(field.value)
          return (
            <div className="settlement-setting" key={rule}>
              <label htmlFor={fieldId}><Icon size={14} aria-hidden="true" /> {title}</label>
              <select
                id={fieldId}
                value={field.mode}
                onChange={(e) => onChange({ ...draft, [rule]: { ...field, mode: e.target.value as RuleDraft['mode'] } })}
              >
                <option value="default">默认 · {ruleValue(rule, original[rule])}</option>
                <option value="custom">自定义</option>
                <option value="off">{ruleValue(rule, 0)}</option>
              </select>
              {field.mode === 'custom' && (
                <div className="settlement-input">
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    aria-label={title + '数值（' + unit + '）'}
                    aria-invalid={!!error}
                    aria-describedby={fieldId + '-hint' + (error ? ' ' + fieldId + '-error' : '')}
                    value={field.value}
                    onChange={(e) => onChange({ ...draft, [rule]: { ...field, value: e.target.value } })}
                  />
                  <span>{unit === '分钟' ? '战场分钟' : unit}</span>
                  {!error && unit === '分钟' && current >= 60 && <small>{duration(current)}</small>}
                </div>
              )}
              {rule === 'timeLimit' && field.mode === 'custom' && (
                <div className="settlement-presets" role="group" aria-label="常用整局时长">
                  {timePresets.map((minutes) => (
                    <button
                      key={minutes}
                      type="button"
                      aria-pressed={field.value === String(minutes)}
                      onClick={() => onChange({ ...draft, timeLimit: { ...field, value: String(minutes) } })}
                    >
                      {minutes / 60} 小时
                    </button>
                  ))}
                </div>
              )}
              <small className="settlement-hint" id={fieldId + '-hint'}>{hint}</small>
              {error && <small className="settlement-error" id={fieldId + '-error'} role="alert">{error}</small>}
            </div>
          )
        })}
        <p className="settlement-lock"><LockKeyhole size={13} aria-hidden="true" /> 开局后锁定。</p>
      </fieldset>
    </details>
  )
}

export type SettlementPreviewLoader = (code: string, signal: AbortSignal) => Promise<RoomSettlementPreview>

function PreviewLookup({ code, loadPreview }: { code: string; loadPreview: SettlementPreviewLoader }) {
  const [preview, setPreview] = useState<RoomSettlementPreview | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    const signal = controller.signal
    async function lookup() {
      try {
        const next = await loadPreview(code, signal)
        if (!signal.aborted) setPreview(next)
      } catch {
        if (!signal.aborted) setFailed(true)
      }
    }
    void lookup()
    return () => controller.abort()
  }, [code, loadPreview, attempt])

  if (failed) {
    return (
      <div className="settlement-preview-status">
        <span role="status">未能读取规则。请核对房间码，或重试。</span>
        <button type="button" onClick={() => { setFailed(false); setAttempt((n) => n + 1) }}>重试</button>
      </div>
    )
  }
  if (!preview) return <p className="settlement-preview-status" role="status">正在读取房间规则…</p>
  const rules = preview.settlement
  return (
    <section aria-label="房间结算规则" className="settlement-preview">
      <header>
        <Flag size={16} aria-hidden="true" />
        <strong>{preview.scenarioName}</strong>
        <span className="settlement-lock"><LockKeyhole size={13} aria-hidden="true" /> 规则已锁定</span>
      </header>
      <dl>
        {applicableRules(preview.victoryTarget).map((rule) => (
          <div key={rule}>
            <dt>{ruleCopy[rule].title}</dt>
            <dd>{ruleValue(rule, rules[rule])}</dd>
          </div>
        ))}
      </dl>
      {rules.timeLimit > 0 && <p>暂停不计时。到时若仍未分胜负，控制分高者胜，同分平局。</p>}
      <p>全歼{preview.hasHeadquarters ? '、占领敌方全部战略中枢' : ''}
        {(preview.victoryTarget ?? 0) > 0 ? '和主动投降仍可结算。' : '仍可结算。'}
      </p>
    </section>
  )
}

export function SettlementJoinPreview({ code, loadPreview }: { code: string; loadPreview: SettlementPreviewLoader }) {
  const normalizedCode = code.trim().toUpperCase()
  if (!/^[A-Z0-9]{6}$/.test(normalizedCode)) {
    return <p className="settlement-preview-status">输入 6 位房间码可预览结算规则。</p>
  }
  return <PreviewLookup key={normalizedCode} code={normalizedCode} loadPreview={loadPreview} />
}
