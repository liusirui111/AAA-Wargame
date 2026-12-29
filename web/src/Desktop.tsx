import { Maximize, Minimize } from 'lucide-react'
import { useEffect, useState } from 'react'

declare global {
  interface Window {
    frontDesktop?: string
    frontServerId?: string
    toggleFrontScreen?: () => Promise<boolean>
  }
}

export const desktop = Boolean(window.frontDesktop)
export const gameUrl = window.frontDesktop ?? new URL(location.pathname, location.origin).href
let full = false

export function WindowControl() {
  const [active, setActive] = useState(full)
  useEffect(() => {
    function update() {
      setActive(full)
    }
    window.addEventListener('front-size', update)
    return () => window.removeEventListener('front-size', update)
  }, [])
  if (!desktop) return null
  const caption = active ? '退出全屏' : '全屏'
  return (
    <button
      type="button"
      className="icon-btn window-size"
      aria-label={caption}
      title={caption + ' · F11'}
      onClick={toggle}
    >
      {active ? <Minimize size={18} /> : <Maximize size={18} />}
    </button>
  )
}

async function toggle() {
  full = await window.toggleFrontScreen!()
  window.dispatchEvent(new Event('front-size'))
}

if (desktop) {
  window.addEventListener('keydown', (e) => {
    if (e.key === 'F11') {
      e.preventDefault()
      if (!e.repeat) void toggle()
    }
  })
  window.addEventListener('dragover', (e) => e.preventDefault())
  window.addEventListener('drop', (e) => e.preventDefault())
}
