import { useEffect, useLayoutEffect, useRef, useImperativeHandle, type Ref } from 'react'
import { Application } from 'pixi.js'
// 使用不依赖动态生成脚本的渲染实现，适配服务器的内容安全策略。
import 'pixi.js/unsafe-eval'
import type { MapProps } from '../types'
import { PAPER } from './landscape'
import { MapScene } from './scene'
import type { CombatPin } from './combatSites'

export type CameraControls = Pick<MapScene, 'returnToView' | 'jumpToView'> & {
  viewpoint: () => ReturnType<MapScene['viewpoint']> | undefined
}

export default function MapView({ ref, onHistory, onCombatPins, ...props }: MapProps & {
  ref?: Ref<CameraControls>
  onHistory?: (available: boolean) => void
  onCombatPins?: (pins: CombatPin[]) => void
}) {
  const host = useRef<HTMLDivElement>(null)
  const current = useRef(props)
  const scene = useRef<MapScene | null>(null)

  useImperativeHandle(ref, () => ({
    returnToView: () => scene.current?.returnToView(),
    viewpoint: () => scene.current?.viewpoint(),
    jumpToView: view => scene.current?.jumpToView(view),
  }), [])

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
      scene.current = new MapScene(app, element, current.current, onHistory, onCombatPins)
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
