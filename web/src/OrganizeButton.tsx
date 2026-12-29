import { useLayoutEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Modal } from './common'
import { armyName, type Formation } from './formation'
import type { ArmyOrder } from './types'
import './organize-preview.css'

type Props = {
  f: Formation
  children: ReactNode
  className: string
  label?: string
}

// 两个入口共用同一预览和确认逻辑。挂到页面顶层，避免军栏横滚和侧栏按钮样式影响弹窗。
export function OrganizeButton({ f, children, className, label }: Props) {
  const [open, show] = useState(false)
  const title = '预览全军编组 · ' + f.labels.map((name, i) => name + ' ' + f.sectors[i] + ' 支').join(' · ')
  return <>
    <button type="button" className={className} title={title} aria-label={label} aria-haspopup="dialog"
      disabled={f.busy} onClick={() => show(true)}
      onKeyDown={e => {
        if (e.repeat && (e.key === 'Enter' || e.key === ' ')) e.preventDefault()
      }}>
      {children}
    </button>
    {open && createPortal(<Preview f={f} close={() => show(false)} />, document.body)}
  </>
}

function Preview({ f, close }: { f: Formation; close: () => void }) {
  // 按区核对成员身份。区内移动、行军进度和列表顺序不改变分组，同人数跨区互换也要重核。
  const members = (i: number) => f.sectorMembers[i].map(u => u.id).sort()
  const expectedSectors: NonNullable<ArmyOrder['expectedSectors']> = [members(0), members(1), members(2)]
  const current = { side: f.own[0].side, labels: f.labels, expectedSectors }
  const [reviewed, review] = useState<typeof current | null>(current)
  const [submitted, submit] = useState<ArmyOrder>()
  const [checked, markChecked] = useState<number>()
  const result = f.organizeReceipt
  const waiting = result?.status === 'awaiting'
  const rejected = result?.status === 'rejected' && checked !== result.requestId
  const changed = rejected || JSON.stringify(reviewed) !== JSON.stringify(current)
  useLayoutEffect(() => {
    if (submitted && result?.order === submitted && result.status === 'accepted') close()
  }, [result, submitted, close])
  useLayoutEffect(() => {
    // 换区后又回原区，也不能沿用先前的确认手势。
    if (changed) review(null)
  }, [changed])
  return (
    <div onKeyDownCapture={e => {
      if (e.repeat && (e.key === 'Enter' || e.key === ' ')) e.preventDefault()
    }}>
      <Modal title="战区编组预览" close={close}>
        <section className="organize-preview">
          <p>按驻地编组己方全部 <b>{f.own.length} 支</b>部队，包含未选中的部队。编制与队友共享。</p>
          <p>保留行军路线、进度和续站。各军待命，如需撤销须逐军解散。</p>
          <div className="organize-groups">
            {f.sectorMembers.map((group, i) => group.length ? (
              <details key={i}>
                <summary>
                  <strong>{f.labels[i]}</strong>
                  <span>{armyName(i + 1)}</span>
                  <b>{group.length} 支</b>
                </summary>
                <ul>{group.map(u => <li key={u.id}>{u.name}</li>)}</ul>
              </details>
            ) : <div key={i} className="organize-empty">{f.labels[i]} · 0 支，跳过第{i + 1}军</div>)}
          </div>
          <footer>
            {waiting ? <p role="status">编组命令已发送，等待回执。</p> : changed && (
              <p role="alert">{rejected ? '编组未生效，请重新核对最新分组。' : '成员已变动，已列出最新分组。请重新核对。'}</p>
            )}
            {!waiting && changed && (
              <button key="review" className="primary" type="button" onClick={() => {
                markChecked(result?.requestId)
                review(current)
              }}>重新核对</button>
            )}
            <button type="button" className="organize-cancel" onClick={close}>{waiting ? '收起预览' : '取消'}</button>
            {!waiting && !changed && (
              <button key="confirm" className="primary" type="button" disabled={f.busy}
                onClick={e => {
                  if (e.detail > 1 || !reviewed || changed || !f.canOrganize || f.busy) return
                  // 发送已核对的快照，不以发送瞬间重新生成的列表替换。
                  const order = f.organize(reviewed.expectedSectors)
                  if (order) submit(order)
                }}>
                确认编组
              </button>
            )}
          </footer>
        </section>
      </Modal>
    </div>
  )
}
