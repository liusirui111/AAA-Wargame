import { useEffect, useLayoutEffect, useRef } from 'react'
import { Application } from 'pixi.js'
// 使用不依赖动态生成脚本的渲染实现，适配服务器的内容安全策略。
import 'pixi.js/unsafe-eval'
import type { MapProps } from '../types'
import { PAPER } from './landscape'
import { MapScene } from './scene'

export default function MapView(props: MapProps) {
  const host = useRef<HTMLDivElement>(null)
  const current = useRef(props)
  const scene = useRef<MapScene | null>(null)

  useLayoutEffect(() => {
    current.current = props
    scene.current?.update(props)
  })

  useEffect(() => {
    const element = host.current!
    const app = new Application()
    let disposed = false
    // 使用 Pixi 的二维渲染器直接合成纸张和军标纹理，静止时不运行渲染循环。
    void app.init({
      preference: 'canvas', autoStart: false, autoDensity: true, background: PAPER,
      resolution: Math.min(window.devicePixelRatio, 2),
    }).then(() => {
      if (disposed) {
        app.destroy(true, true)
        return
      }
      scene.current = new MapScene(app, element, current.current)
    })
    return () => {
      disposed = true
      scene.current?.destroy()
      scene.current = null
    }
  }, [])

  return <div ref={host} className="map-view" role="img" aria-label={props.scenario.name + '六角战场地图'}
    style={{ position: 'absolute', inset: 0, overflow: 'hidden', background: PAPER,
      touchAction: 'none', userSelect: 'none',
      cursor: props.editing || props.field?.drawing || props.field?.box ? 'crosshair' : props.field ? 'default' : 'grab' }} />
}
