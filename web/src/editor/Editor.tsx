import { useEffect, useMemo, useReducer, useRef, useState } from 'react'
import {
  ArrowLeft, Check, Download, DraftingCompass, FilePlus2, FolderOpen, Grid2X2,
  Maximize, Minus, MousePointerClick, Plus, Redo2, Undo2,
} from 'lucide-react'
import MapView from '../map/MapView'
import type { MapProps, Scenario } from '../types'
import { begin, change, checkMap, describeCell, paint, type Tool } from './model'
import Tools, { toolName } from './Tools'
import { Modal } from '../common'
import EditorDialog, { type DialogMode } from './EditorDialog'
import './editor.css'
import type { DraftReceipt } from './localDraft'
import LocalDrafts from './LocalDrafts'
import { confirmUnitLine, previewUnitLine } from './unitLine'
import { DeploymentStatus } from './DeploymentStatus'
import { confirmUnitRemoval, previewUnitRemoval, type UnitRemovalTarget } from './unitRemoval'
import { UnitRemovalStatus } from './UnitRemovalStatus'

interface Props {
  initial: Scenario
  onClose: () => void
  onUse: (scenario: Scenario) => void
  notify: (text: string) => void
}

function download(scenario: Scenario) {
  const blob = new Blob([JSON.stringify(scenario, null, 2)], { type: 'application/json' })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = scenario.name.replace(/[\\/:*?"<>|]/g, '_') + '.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

export default function Editor({ initial, onClose, onUse, notify }: Props) {
  const [history, dispatch] = useReducer(change, initial, begin)
  const { present: scenario, past, future } = history
  // 只标记成功切换的作品，撤销重做沿用历史快照的身份。
  const replacements = useRef(new WeakSet<Scenario>())
  const start = useRef(scenario)
  const file = useRef<HTMLInputElement>(null)
  const [receipt, report] = useState<DraftReceipt>(null)
  const [dialog, setDialog] = useState<DialogMode | null>(null)
  const [selectedTool, setBrush] = useState<Tool>({ type: 'terrain', terrain: 'plain' })
  const brush: Tool = selectedTool
  const [grid, setGrid] = useState(true)
  const [focus, setFocus] = useState<MapProps['focus']>(null)
  const [spacing, setSpacing] = useState(0)
  const [hover, setHover] = useState<number | null>(null)
  const [line, setLine] = useState<{ start?: number; end?: number } | null>(null)
  const [removal, setRemoval] = useState<UnitRemovalTarget[] | null>(null)
  const selection = useMemo(() => {
    if (removal?.length) return previewUnitRemoval(scenario, removal)
  }, [scenario, removal])

  // 只核对点按，拖图和双指缩放仍由画布处理。取消沿线后，旧手势不能落回单格画笔。
  const press = useRef<{ line: typeof line; removal: typeof removal; brush: Tool; history: typeof history } | null>(null)
  function release() {
    press.current = null
  }
  const preview = useMemo(() => {
    if (brush.type === 'unit' && line?.start !== undefined && line.end !== undefined)
      return previewUnitLine(scenario, [line.start, line.end], brush)
  }, [scenario, brush, line])
  const deployment = useMemo(() => {
    if (selection && 'selected' in selection) return { line: selection.selected.map(u => u.at), skipped: [] }
    if (line?.start === undefined) return
    if (!preview) return { line: [line.start], skipped: [] }
    // 超长时只标起点及未能接通的终点，不能把截断的前段画成可放置预览。
    if (line.end !== undefined && preview.line.at(-1) !== line.end)
      return { line: [line.start, line.end], skipped: [{ at: line.end }] }
    return { line: preview.line, skipped: preview.skipped }
  }, [line, preview, selection])

  // 预览不进入历史和草稿。换图、撤销、重做或其他编辑都会清除端点。
  function update(action: Parameters<typeof change>[1]) {
    setLine(null)
    setRemoval(null)
    dispatch(action)
  }

  function choose(next: Tool) {
    if (next.type !== 'unit') setLine(null)
    setRemoval(null)
    setBrush(next)
  }

  function commitRemoval() {
    if (!selection) return
    const result = confirmUnitRemoval(scenario, selection)
    if ('message' in result) notify(result.message)
    else update(result.scenario)
  }

  function commitLine() {
    if (!preview) return
    const result = confirmUnitLine(scenario, preview)
    if ('message' in result) notify(result.message)
    else update(result.scenario)
  }

  function zoom(action: 'in' | 'out' | 'reset') {
    setFocus(prev => ({ action, seq: (prev?.seq ?? 0) + 1 }))
  }

  function locate(at: number) {
    setFocus(prev => ({ action: 'locate', at, seq: (prev?.seq ?? 0) + 1 }))
  }

  useEffect(() => {
    if (dialog) return
    function onKey(e: KeyboardEvent) {
      if (document.querySelector('dialog[open]')) return
      if (e.key === 'Escape' && !e.isComposing) {
        setLine(null)
        setRemoval(null)
        return
      }
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.isComposing) return
      const key = e.key.toLowerCase()
      if (key !== 'z' && key !== 'y') return
      e.preventDefault()
      update(key === 'y' || e.shiftKey ? 'redo' : 'undo')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [dialog])

  function onCell(at: number, rightClick: boolean) {
    const start = press.current
    if (start && (start.line !== line || start.removal !== removal || start.brush !== brush || start.history !== history)) return
    if (removal) {
      const unit = scenario.units.find(u => u.at === at)
      if (!unit || rightClick) return
      const { id } = unit
      setRemoval(removal.some(u => u.id === id)
        ? removal.filter(u => u.id !== id)
        : [...removal, { id, at }])
      return
    }
    if (line && brush.type === 'unit' && !rightClick) {
      setLine(previous => previous?.start === undefined ? { start: at } : { start: previous.start, end: at })
      return
    }
    if (rightClick || brush.type === 'name') {
      setDialog({ mode: 'place', at })
      return
    }
    if (brush.type === 'objectiveSettings') {
      if (!scenario.cells[at].objective) notify('请点选已有据点。')
      else setDialog({ mode: 'objective', at })
      return
    }
    const result = paint(scenario, at, brush)
    if ('message' in result) notify(result.message)
    else update(result.scenario)
  }

  function replaceMap(next: Scenario) {
    replacements.current.add(next)
    update(next)
    setHover(null)
    zoom('reset')
  }

  type Switch = { next: Scenario; imported: boolean }
  const [request, requestSwitch] = useState<Switch | null>(null)
  const [warning, warn] = useState<Switch | null>(null)

  function acceptSwitch({ next, imported }: Switch) {
    warn(null)
    replaceMap(next)
    if (imported) notify('已导入「' + next.name + '」，撤销可恢复原图。')
  }

  // 异步导入完成时用当前作品核对，不能沿用选文件时的保存状态。
  useEffect(() => {
    if (!request || dialog || warning) return
    requestSwitch(null)
    if (scenario !== start.current) {
      let safe = false
      try {
        safe = receipt?.scenario === scenario && localStorage.getItem(receipt.key) === receipt.raw
      } catch {
        // 读取被拒绝时，不能确认原稿仍在。
      }
      if (!safe) return warn(request)
    }
    acceptSwitch(request)
  }, [request, dialog, warning, scenario, receipt])

  const [failure, setFailure] = useState<{ name: string; reason: string } | null>(null)
  const attempt = useRef(0)
  function closeFailure() {
    attempt.current++
    setFailure(null)
  }

  async function loadMap(source: File) {
    const serial = ++attempt.current
    let data: unknown
    try {
      data = JSON.parse(await source.text())
    } catch {
      if (serial === attempt.current) setFailure({ name: source.name, reason: '无法读取地图，请选择格式正确的 JSON 文件。' })
      return
    }
    if (serial !== attempt.current) return
    const result = checkMap(data)
    if ('message' in result) {
      setFailure({ name: source.name, reason: result.message })
      return
    }
    setFailure(null)
    requestSwitch({ next: result.scenario, imported: true })
  }

  function submit(action: 'export' | 'use') {
    const result = checkMap(scenario)
    if ('message' in result) notify(result.message)
    else if (action === 'export') download(result.scenario)
    else onUse(result.scenario)
  }

  function back() {
    if (scenario === start.current) onClose()
    else setDialog({ mode: 'leave' })
  }

  return (
    <div className="editor">
      <header className="editor-header">
        <button type="button" className="editor-back" aria-label="返回" title="返回" onClick={back}>
          <ArrowLeft /><span>返回</span>
        </button>
        <h1><DraftingCompass />地图编辑器</h1>
        <nav aria-label="地图文件">
          <button type="button" onClick={() => setDialog({ mode: 'new' })} aria-label="新建" title="新建空白地图">
            <FilePlus2 /><span>新建</span>
          </button>
          <button type="button" onClick={() => file.current?.click()} aria-label="导入" title="导入 JSON 地图">
            <FolderOpen /><span>导入</span>
          </button>
          <input ref={file} type="file" accept=".json,application/json" hidden onChange={e => {
            const source = e.target.files?.[0]
            e.target.value = ''
            if (source) void loadMap(source)
          }} />
          <button type="button" aria-label="导出" title="导出 JSON 地图" onClick={() => submit('export')}>
            <Download /><span>导出</span>
          </button>
          <LocalDrafts replacements={replacements.current} report={report} scenario={scenario} restore={replaceMap} notify={notify} />
        </nav>
        <button type="button" className="editor-use" onClick={() => submit('use')}><Check />使用此地图</button>
      </header>

      <section className="editor-board" aria-label="编辑地图" data-deploying={!!line || !!removal}>
        <div className="editor-stage">
          <div className="editor-canvas"
            onPointerDownCapture={() => { press.current = { line, removal, brush, history } }}
            onPointerUp={release} onPointerCancel={release}>
            <MapView scenario={scenario} selectedId={null} side={brush.type === 'unit' ? brush.side : 'blue'}
              deployment={deployment}
              grid={grid} editing focus={focus} onCell={onCell} onHover={setHover} onZoom={setSpacing} />
          </div>
          <div className="editor-controls editor-history">
            <button type="button" aria-label="撤销" title="撤销 (Ctrl+Z)" disabled={!past.length} onClick={() => update('undo')}><Undo2 /></button>
            <button type="button" aria-label="重做" title="重做 (Ctrl+Y)" disabled={!future.length} onClick={() => update('redo')}><Redo2 /></button>
            <button type="button" aria-label="显示网格" title={grid ? '隐藏网格' : '显示网格'} aria-pressed={grid} onClick={() => setGrid(!grid)}><Grid2X2 /></button>
          </div>
          <div className="editor-controls editor-zoom">
            <button type="button" aria-label="缩小" title="缩小" onClick={() => zoom('out')}><Minus /></button>
            <button type="button" aria-label="放大" title="放大" onClick={() => zoom('in')}><Plus /></button>
            <button type="button" aria-label="复位" title="显示全图" onClick={() => zoom('reset')}><Maximize /></button>
          </div>
          {spacing > 0 && <div className="editor-scale">1 格<i style={{ width: spacing }} /></div>}
        </div>
        {removal ? <UnitRemovalStatus preview={selection} confirm={commitRemoval} cancel={() => setRemoval(null)} /> :
        line ? <DeploymentStatus tool={toolName(brush, scenario)} width={scenario.width}
          start={line.start} end={line.end} preview={preview} confirm={commitLine} cancel={() => setLine(null)} /> :
        <div className="editor-status">
          <strong><MousePointerClick />{toolName(brush, scenario)}</strong>
          {hover !== null && scenario.cells[hover]
            ? <span>{hover % scenario.width + 1} 列 {Math.floor(hover / scenario.width) + 1} 行　{describeCell(scenario, hover)}</span>
            : <span>点按格子编辑 · 拖动平移<span className="editor-pointer-tip"> · 右键改地名</span></span>}
        </div>}
      </section>
      <Tools scenario={scenario} brush={removal ? { type: 'batchRemoval' } : brush} choose={choose} locate={locate} rename={() => setDialog({ mode: 'rename' })}
        toggleRemoval={() => { setLine(null); setRemoval(removal ? null : []) }}
        deploying={!!line} toggleDeployment={() => setLine(line ? null : {})}
        rules={() => setDialog({ mode: 'rules' })} />
      {failure && <Modal title="地图导入失败" close={closeFailure}>
        <div className="modal-body" style={{ overflowWrap: 'anywhere' }}>
          <p><bdi>{failure.name}</bdi></p>
          <p role="alert">{failure.reason}</p>
          <p>当前地图未替换。请检查导入文件，提示中的坐标仅指该文件。</p>
          <button type="button" className="primary" onClick={() => file.current?.click()}>重新选择文件</button>
        </div>
      </Modal>}
      {warning && <Modal title="当前作品尚未安全保存" close={() => warn(null)}>
        <div className="modal-body" style={{ overflowWrap: 'anywhere' }}>
          <p role="alert">「{scenario.name}」未保存或无法核实草稿。切换到「{warning.next.name}」可能丢失当前修改。</p>
          <p>建议先保留当前稿，在「草稿」中选择「保存当前草稿」。</p>
          <button type="button" onClick={() => warn(null)}>保留当前稿</button>
          <button type="button" onClick={() => acceptSwitch(warning)}>
            {warning.imported ? '放弃修改并导入' : '放弃修改并新建'}
          </button>
        </div>
      </Modal>}
      {dialog && <EditorDialog receipt={receipt} dialog={dialog} scenario={scenario} close={() => setDialog(null)}
        save={dialog.mode === 'new' ? next => requestSwitch({ next, imported: false }) : update} leave={onClose} />}
    </div>
  )
}
