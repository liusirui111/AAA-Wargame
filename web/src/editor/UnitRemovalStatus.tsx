import type { UnitRemovalPreview } from './unitRemoval'
import './unit-removal.css'

interface Props {
  preview?: UnitRemovalPreview
  confirm: () => void
  cancel: () => void
}

export function UnitRemovalStatus({ preview, confirm, cancel }: Props) {
  const counts = preview && 'selected' in preview ? preview : undefined
  return (
    <div className="deployment-status unit-removal-status">
      <div role="status" aria-live="polite">
        <strong>蓝方 {counts?.blue ?? 0} 支 · 红方 {counts?.red ?? 0} 支</strong>
        {preview && 'message' in preview ? <span className="deployment-error">{preview.message}</span> :
          <span>点选部队 · 再点取消</span>}
      </div>
      <button type="button" onClick={cancel}>取消</button>
      <button type="button" onClick={confirm} disabled={!counts}>确认移除</button>
    </div>
  )
}
