import { useState } from 'react'
import { Modal } from './common'
import './battle-layout.css'

const defaults = {
  sidebar: true, score: false, latest: false, armies: true, orders: true,
  details: false, tips: false, chart: true, tools: true,
}
type Panel = keyof typeof defaults
const sections: [Panel, string][] = [
  ['sidebar', '战场侧栏 · F8'], ['score', '战果细目'], ['latest', '最新战报'],
  ['armies', '集团军快捷栏'], ['orders', '选中时展开命令'], ['details', '军团详细设置'],
  ['tips', '空选时显示教学'], ['chart', '小地图与比例尺'], ['tools', '地图工具'],
]
const prefix = 'front1914.panels.'
export function useBattleLayout() {
  // 只保存各区开关，净地图临时覆盖显示，不写入房间或军情。
  const [clean, setClean] = useState(false)
  // 默认只给开局短提示，主动关闭教学时一起隐藏。
  const [openingTips, setOpeningTips] = useState(() => localStorage.getItem(prefix + 'tips') !== '0')
  const [panels, setPanels] = useState(() => {
    const result = { ...defaults }
    for (const [key] of sections) {
      const saved = localStorage.getItem(prefix + key)
      if (saved !== null) result[key] = saved === '1'
    }
    return result
  })
  function change(key: Panel, next: boolean) {
    localStorage.setItem(prefix + key, next ? '1' : '0')
    if (key === 'tips') setOpeningTips(next)
    setPanels(prev => ({ ...prev, [key]: next }))
  }
  function reset() {
    for (const [key] of sections) localStorage.removeItem(prefix + key)
    setOpeningTips(true)
    setPanels(defaults)
    setClean(false)
  }
  return { clean, setClean, panels, openingTips, change, reset }
}

export function LayoutMenu({ layout, close, locked }: {
  layout: ReturnType<typeof useBattleLayout>; close: () => void; locked: boolean
}) {
  return <Modal title="战场布局" close={close}>
    <div className="panel-index">
      {sections.map(([key, label]) => (
        <label key={key}>
          <input type="checkbox" checked={layout.panels[key]} disabled={key === 'sidebar' && locked}
            onChange={e => layout.change(key, e.target.checked)} />
          {label}
        </label>
      ))}
      <p>布局记在本机。按 I 临时收起，按原键恢复。</p>
      <footer>
        <button onClick={layout.reset}>恢复默认</button>
        <button onClick={() => { layout.setClean(false); close() }}>查看布局</button>
      </footer>
    </div>
  </Modal>
}
