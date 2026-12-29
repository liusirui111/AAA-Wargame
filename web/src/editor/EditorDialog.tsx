import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { DraftReceipt } from './localDraft'
import { X } from 'lucide-react'
import type { Scenario, Side } from '../types'
import {
  blankMap, describeCell, dimensionMessage, extent, factionNames, heightRange, mapNameLimit, maxPointValue,
  paint, placeNameLimit, setVictoryTarget, victoryOverview, widthRange,
} from './model'

export type DialogMode = { mode: 'new' | 'rename' | 'leave' | 'rules' } | { mode: 'place' | 'objective'; at: number }

interface Props {
  receipt: DraftReceipt
  dialog: DialogMode
  scenario: Scenario
  close: () => void
  save: (next: Scenario) => void
  leave: () => void
}

const titles = {
  new: '新建空白地图', rename: '修改地图名称', place: '编辑地名',
  leave: '返回大厅？', rules: '胜利规则', objective: '据点设置',
}

export default function EditorDialog({ receipt, dialog, scenario, close, save, leave }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const [error, setError] = useState('')
  const { mode } = dialog
  function draftStatus() {
    if (mode !== 'leave' || receipt?.scenario !== scenario) return 'failed'
    try { return localStorage.getItem(receipt.key) === receipt.raw ? 'saved' : 'changed' }
    catch { return 'unknown' }
  }
  const [status, setStatus] = useState(draftStatus)
  useEffect(() => {
    if (mode !== 'leave') return
    const refresh = () => setStatus(draftStatus())
    window.addEventListener('storage', refresh)
    return () => window.removeEventListener('storage', refresh)
  }, [mode, receipt, scenario])
  const [text, setText] = useState(mode === 'place' ? scenario.cells[dialog.at].name ?? ''
    : mode === 'rename' ? scenario.name : '新地图')
  const [scoring, setScoring] = useState(!!scenario.victoryTarget || scenario.theater === 'east')
  const objective = mode === 'objective' ? scenario.cells[dialog.at] : undefined
  const [owner, setOwner] = useState(objective?.owner ?? '')
  const [headquarters, setHeadquarters] = useState(!!objective?.hq)
  const factions = factionNames(scenario)
  const overview = mode === 'rules' ? victoryOverview(scenario) : undefined
  const limit = mode === 'place' ? placeNameLimit : mapNameLimit

  useEffect(() => {
    const modal = ref.current!
    modal.showModal()
    const input = modal.querySelector('input')
    input?.focus()
    input?.select()
    return () => modal.close()
  }, [])

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (mode === 'leave') {
      // 确认前再核对，避免其他标签页刚刚移除草稿。
      const latest = draftStatus()
      if (latest !== status) return setStatus(latest)
      leave()
      return
    }
    const form = new FormData(e.currentTarget)
    if (mode === 'rules') {
      const target = Number(form.get('target'))
      if (scoring && (!Number.isInteger(target) || target < 1)) return setError('请填写大于 0 的整数胜利目标。')
      const result = setVictoryTarget(scenario, scoring ? target : 0)
      if ('message' in result) return setError(result.message)
      save(result.scenario)
      close()
      return
    }
    if (mode === 'objective') {
      const level = form.get('townLevel')
      const vp = scenario.victoryTarget ? Number(form.get('vp')) : 1
      if (!Number.isInteger(vp) || vp < 1 || vp > maxPointValue) return setError('据点分值须为 1 至 20 的整数。')
      const result = paint(scenario, dialog.at, {
        type: 'objective', owner, vp: vp === 1 && objective?.vp !== 1 ? 0 : vp, hq: headquarters,
        townLevel: level ? Number(level) as 1 | 2 | 3 : null,
      })
      if ('message' in result) return setError(result.message)
      save(result.scenario)
      close()
      return
    }
    const name = text.trim()
    if (mode !== 'place' && !name) return setError('请填写地图名称。')
    if ([...name].length > limit || /\p{Cc}/u.test(name)) return setError('请输入不超过 ' + limit + ' 个可见字符。')
    if (mode === 'new') {
      const width = Number(form.get('width'))
      const height = Number(form.get('height'))
      if (!Number.isInteger(width) || width < extent.minWidth || width > extent.maxWidth ||
          !Number.isInteger(height) || height < extent.minHeight || height > extent.maxHeight) {
        return setError(dimensionMessage)
      }
      save(blankMap(name, width, height))
    } else if (mode === 'rename') {
      if (name !== scenario.name) save({ ...scenario, name })
    } else if (dialog.mode === 'place') {
      const result = paint(scenario, dialog.at, { type: 'name', name })
      if ('message' in result) return setError(result.message)
      save(result.scenario)
    }
    close()
  }

  return (
    <dialog className="editor-dialog" ref={ref} aria-label={titles[mode]} onCancel={close}
      onClick={e => { if (e.target === ref.current) close() }}>
      <form onSubmit={submit} noValidate>
        <header>
          <h2>{titles[mode]}</h2>
          <button type="button" aria-label="关闭" onClick={close}><X /></button>
        </header>
        {mode === 'leave' && <p aria-live="polite">{status === 'saved'
          ? '当前修改已保存为本机草稿。下次进入编辑器可从「草稿」恢复，尚未用于战役。'
          : (status === 'changed' ? '对应草稿已删除或更改。' : status === 'unknown' ? '无法核实本机草稿。' : '当前修改未保存到草稿。')
            + '返回可能丢失修改。请继续编辑，在「草稿」中选择「保存当前草稿」。'}</p>}
        {mode === 'rules' && overview && <>
          <label>胜利模式
            <select value={scoring ? 'points' : 'classic'} onChange={e => {
              setScoring(e.target.value === 'points')
              setError('')
            }}>
              <option value="classic" disabled={scenario.theater === 'east'}>控制过半据点两小时</option>
              <option value="points">达到目标胜利点</option>
            </select>
          </label>
          {scoring ? <>
            <label>胜利目标（分）
              <input name="target" type="number" min={1} step={1} required
                defaultValue={scenario.victoryTarget || Math.floor(overview.total / 2) + 1} />
            </label>
            <p>
              {factions.blue}开局 {overview.scores.blue} 分 · 中枢 {overview.headquarters.blue} 座<br />
              {factions.red}开局 {overview.scores.red} 分 · 中枢 {overview.headquarters.red} 座
            </p>
            <p>{overview.total ? `总分 ${overview.total}，目标须为 ${Math.floor(overview.total / 2) + 1} 至 ${overview.total} 分。`
              : '添加据点后可计算总分。'} 导出或使用前，双方开局分数须低于目标。</p>
          </> : scenario.victoryTarget ? <p>保存后会清除胜利点目标、据点分值和战略中枢。可以用撤销恢复。</p> : null}
          {scenario.theater === 'east' && <p>东线使用胜利点模式，部队按北、中、南分区。</p>}
        </>}
        {mode === 'objective' && objective && <>
          <p>{dialog.at % scenario.width + 1} 列 {Math.floor(dialog.at / scenario.width) + 1} 行　{describeCell(scenario, dialog.at)}</p>
          <div className="editor-dimensions">
            <label>开局归属
              <select value={owner} onChange={e => {
                const next = e.target.value as Side | ''
                setOwner(next)
                if (!next) setHeadquarters(false)
              }}>
                <option value="">中立</option>
                <option value="blue">{factions.blue}</option>
                <option value="red">{factions.red}</option>
              </select>
            </label>
            {!!scenario.victoryTarget && <label>分值（1 至 20）
              <input name="vp" type="number" required min={1} max={maxPointValue} defaultValue={objective.vp || 1} />
            </label>}
          </div>
          {objective.terrain === 'town' && <label>城镇等级
            <select name="townLevel" defaultValue={objective.townLevel ?? ''}>
              <option value="">自动判定</option>
              <option value="1">1 级 · 步兵 45 分钟</option>
              <option value="2">2 级 · 增加骑兵 60 分钟</option>
              <option value="3">3 级 · 增加炮兵 90 分钟</option>
            </select>
            <small>自动判定时，中枢或至少 4 分为 3 级，3 分为 2 级，其余为 1 级。</small>
          </label>}
          {!!scenario.victoryTarget && <>
          <label className="editor-check">
            <input type="checkbox" checked={headquarters} onChange={e => setHeadquarters(e.target.checked)}
              disabled={!owner || objective.terrain !== 'town'} />
            设为战略中枢
          </label>
          <p>只有有归属的城镇据点可设为战略中枢。启用中枢时双方各需至少一处，占领对方全部中枢可迫使其投降。</p></>}
        </>}
        {(mode === 'place' || mode === 'rename' || mode === 'new') && <>
          {mode === 'place' && <p>{dialog.at % scenario.width + 1} 列 {Math.floor(dialog.at / scenario.width) + 1} 行　{describeCell(scenario, dialog.at)}</p>}
          <label>{mode === 'place' ? '地名' : '地图名称'} <small>最多 {limit} 字</small>
            <input aria-label={mode === 'place' ? '地名' : '地图名称'} value={text} onChange={e => setText(e.target.value)} autoComplete="off"
              placeholder={mode === 'place' ? '留空即可移除地名' : '请输入地图名称'} />
          </label>
          {mode === 'new' && <>
            <div className="editor-dimensions">
              <label>列数 <small>{widthRange}</small>
                <input name="width" aria-label="列数" type="number" required min={extent.minWidth} max={extent.maxWidth} defaultValue={extent.defaultWidth} />
              </label>
              <label>行数 <small>{heightRange}</small>
                <input name="height" aria-label="行数" type="number" required min={extent.minHeight} max={extent.maxHeight} defaultValue={extent.defaultHeight} />
              </label>
            </div>
            <p>新图全部为平原。设置至少一个据点，并为双方各部署一支部队即可使用。撤销可恢复原图。</p>
          </>}
          {mode === 'place' && <p>清空后保存即可移除地名，保留此格的地形和标记。</p>}
        </>}
        {error && <p role="alert">{error}</p>}
        <footer>
          <button type="button" onClick={close}>{mode === 'leave' ? '继续编辑' : '取消'}</button>
          <button type="submit">{mode === 'leave' ? (status === 'saved' ? '返回大厅' : '放弃并返回') : mode === 'new' ? '新建地图' : '保存'}</button>
        </footer>
      </form>
    </dialog>
  )
}
