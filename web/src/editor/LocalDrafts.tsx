import { createPortal } from 'react-dom'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Archive } from 'lucide-react'
import { Modal } from '../common'
import type { Scenario } from '../types'
import { deleteDraft, type DraftReceipt, type Draft, newSlot, readDrafts, saveDraft } from './localDraft'
import { readiness } from './model'
import './local-drafts.css'

type Work = { key?: string; receipt?: DraftReceipt }
type Props = { replacements: WeakSet<Scenario>; report: (receipt: DraftReceipt) => void; scenario: Scenario; restore: (s: Scenario) => void; notify: (text: string) => void }

export default function LocalDrafts({ replacements, report, scenario, restore, notify }: Props) {
  // 作品标识不写入地图或存储。历史快照释放后，关联记录也可回收。
  const works = useRef(new WeakMap<Scenario, Work>())
  const active = useRef<Work>({})
  const last = useRef(scenario)
  const [problem, setProblem] = useState('')
  const [list, show] = useState<ReturnType<typeof readDrafts> | null>(null)
  const [pending, select] = useState<Draft | null>(null)
  const [notice, inform] = useState('')
  function remove(d: Draft) {
    try {
      const removed = deleteDraft(localStorage, d)
      if (removed && active.current.key === d.key) active.current.key = undefined
      inform(removed ? '已删除所选草稿，当前编辑保留。' : '草稿已更改或移除，请重新选择。')
    } catch {
      inform('无法删除草稿，请检查本机存储权限。')
    }
    select(null)
    try { show(readDrafts(localStorage)) }
    catch { fail('无法刷新草稿列表，请检查存储权限。') }
  }
  const rows = useMemo(() => list?.drafts.map(d => ({
    ...d, problem: readiness(d.scenario).problem,
  })), [list])
  function fail(message: string) {
    setProblem(message)
    notify(message)
  }
  function save() {
    try {
      const work = active.current
      if (!work.key || (work.receipt && localStorage.getItem(work.key) !== work.receipt.raw)) work.key = newSlot()
      const result = saveDraft(localStorage, work.key, scenario)
      if ('message' in result) return fail('草稿未保存。' + result.message)
      work.receipt = { key: work.key, raw: result.raw, scenario }
      report(work.receipt)
      last.current = scenario
      setProblem('')
      return true
    } catch {
      fail('草稿未保存，请检查本机存储权限和剩余空间。')
    }
  }
  useEffect(() => {
    const work = works.current.get(scenario) ?? (replacements.has(scenario) ? {} : active.current)
    works.current.set(scenario, work)
    active.current = work
    if (work.receipt?.scenario === scenario) {
      last.current = scenario
      report(work.receipt)
      setProblem('')
    } else if (scenario !== last.current) {
      report(null)
      save()
    }
  }, [scenario])
  function open() {
    select(null)
    inform('')
    try { show(readDrafts(localStorage)) }
    catch { fail('无法读取本机草稿，请检查存储权限。') }
  }
  return <>
    <button type="button" aria-label="本机草稿" className="editor-drafts" data-error={!!problem}
      title={problem || '本机草稿 · 修改后自动保存'} onClick={open}>
      <Archive /><span>草稿</span>{problem && <b>!</b>}
    </button>
    {list && createPortal(<Modal title="本机草稿" close={() => show(null)}>
      <div className="modal-body draft-book">
        {pending ? <>
          <p>删除「{pending.scenario.name}」的本机草稿？删除后无法恢复。</p>
          <p>{new Date(pending.saved).toLocaleString('zh-CN')} · 编号 {pending.key.slice(-8)}</p>
          <button autoFocus onClick={() => select(null)}>取消</button>
          <button onClick={() => remove(pending)}>确认删除</button>
        </> : <>
        {notice && <p role="status">{notice}</p>}
        <p>修改地图后自动保存到本机。恢复后可撤销，继续编辑会另存一份。使用或导出仍需通过地图检查。</p>
        {problem && <p role="alert">{problem}</p>}
        <button onClick={() => { if (save()) open() }}>保存当前草稿</button>
        {list.damaged > 0 && <p role="status">已跳过 {list.damaged} 份无效草稿。</p>}
        {!list.drafts.length && <p>本机暂无可恢复草稿。</p>}
        {rows?.map(d => <div key={d.key} className="draft-row">
          <div><strong>{d.scenario.name}</strong>
            <div>{d.problem ? '未完成 · ' + d.problem : '可玩'}</div>
            <time>{new Date(d.saved).toLocaleString('zh-CN', {hour12:false})} · {d.scenario.width} × {d.scenario.height} · 编号 {d.key.slice(-8)}</time>
          </div>
          <button onClick={() => {
            works.current.set(d.scenario, { receipt: d })
            last.current = d.scenario
            setProblem('')
            report(d)
            restore(d.scenario)
            show(null)
            notify('已恢复草稿，撤销可返回原图。')
          }}>恢复</button>
          <button onClick={() => select(d)}>删除</button>
        </div>)}
        </>}
      </div>
    </Modal>, document.body)}
  </>
}
