import type { UnitLinePreview } from './unitLine'
import './deployment.css'

interface Props {
  tool: string
  width: number
  start?: number
  end?: number
  preview?: UnitLinePreview
  confirm: () => void
  cancel: () => void
}

const reasons = { occupied: '占用', river: '河面', sea: '海面' }

export function DeploymentStatus({ tool, width, start, end, preview, confirm, cancel }: Props) {
  const point = (at: number) => (at % width + 1) + '列' + (Math.floor(at / width) + 1) + '行'
  const counts = { occupied: 0, river: 0, sea: 0 }
  for (const item of preview?.skipped ?? []) counts[item.reason]++
  const skipped = (Object.keys(counts) as (keyof typeof counts)[])
    .filter(key => counts[key]).map(key => reasons[key] + ' ' + counts[key]).join('、')
  const ready = preview && 'scenario' in preview
  return (
    <div className="deployment-status">
      <div role="status" aria-live="polite">
        <strong>{tool} · {start === undefined ? '点选起点' : end === undefined
          ? point(start) + ' → 点选终点' : point(start) + ' → ' + point(end)}</strong>
        {!preview ? <span>拖动平移 · 两次点格后预览</span> :
          <>
            {ready ? <span>预览 {preview.line.length} 格 · 将放置 {preview.places.length} 支</span>
              : <span className="deployment-error">{preview.message}</span>}
            {skipped && <span>跳过{skipped}</span>}
            <span>点格改终点</span>
          </>}
      </div>
      <button type="button" onClick={cancel}>取消</button>
      <button type="button" onClick={confirm} disabled={!ready}>确认部署</button>
    </div>
  )
}
