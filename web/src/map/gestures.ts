import type { Camera } from './camera'
import { clamp, type Point } from './ink.ts'
import type { FieldOrders } from '../types'
import { beyondLineLimit, extendLine, lineTarget, type FieldInput } from './fieldInput.ts'

const midpoint = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)

export function gestures(
  canvas: HTMLCanvasElement,
  camera: Camera,
  hover: (p: Point | null) => void,
  click: (p: Point, right: boolean, append?: boolean, concentrate?: boolean) => void,
  changed: () => void,
  field?: FieldInput,
) {
  const controller = new AbortController()
  const options = { signal: controller.signal }
  const pointers = new Map<number, Point>()
  let dragging = false
  let mode: 'pan' | 'box' | 'line' = 'pan'
  let start: Point
  let button = 0,
    shift = false
  let draft: number[] = []
  let focusAtStart: { token: object; at: number | null | undefined } | undefined
  let tokenAtStart: FieldOrders['lineToken']
  let appendAtStart: FieldOrders['appendToken']
  let drawingAtStart: FieldOrders['drawing'] | undefined
  let quick: FieldOrders['quickStage']
  const host = canvas.ownerDocument?.defaultView
  const position = (e: MouseEvent) => {
    const rect = canvas.getBoundingClientRect()
    return { x: e.clientX - rect.left, y: e.clientY - rect.top }
  }

  function clearPreview() {
    if (mode !== 'pan') field?.preview(null, [])
    mode = 'pan'
    quick = undefined
    draft = []
    canvas.style.cursor = ''
  }
  function interrupt() {
    pointers.clear()
    clearPreview()
    hover(null)
  }
  function cancelDrawing() {
    const orders = field?.orders()
    interrupt()
    if (orders?.drawing || orders?.box) orders.cancel()
  }
  function trace(p: Point) {
    const at = lineTarget(camera, p)
    if (at !== null && at !== draft.at(-1)) {
      extendLine(draft, at, camera.cols, camera.rows)
      field!.preview(null, draft, quick, shift)
    }
    return at
  }
  function bounds(p: Point, e: PointerEvent) {
    const end = { x: clamp(p.x, 0, camera.width), y: clamp(p.y, 0, camera.height) }
    return { start, end, shift: shift || !!e.shiftKey }
  }
  // 静止时没有指针移动事件。按下后本次画线锁定追加，松开键不回退。
  function lockAppend() {
    if (mode !== 'line' || shift) return
    shift = true
    field!.preview(null, draft, quick, true)
  }
  host?.addEventListener('blur', interrupt, options)
  host?.addEventListener(
    'keydown',
    (e) => {
      if (
        (e.key !== 'Escape' && e.key !== 'Shift') ||
        e.isComposing ||
        e.defaultPrevented ||
        canvas.ownerDocument.querySelector('dialog[open]')
      )
        return
      if (e.key === 'Shift') return lockAppend()
      if (mode === 'pan' && !field?.orders()?.drawing) return
      e.preventDefault()
      e.stopImmediatePropagation()
      cancelDrawing()
    },
    { ...options, capture: true },
  )
  canvas.addEventListener(
    'contextmenu',
    (e) => {
      e.preventDefault()
      if (mode === 'line') cancelDrawing()
    },
    options,
  )
  canvas.addEventListener(
    'pointerdown',
    (e) => {
      if (e.button > 2 || pointers.size >= 2) return
      const orders = field?.orders()
      if (e.button === 2 && orders?.drawing) {
        cancelDrawing()
        return
      }
      camera.stopZoom()
      canvas.setPointerCapture(e.pointerId)
      const p = position(e)
      pointers.set(e.pointerId, p)
      if (pointers.size > 1) {
        // 双指接管后，即使只剩一根手指也不会提交此前的框选或图线。
        clearPreview()
        dragging = true
        hover(null)
        return
      }
      start = p
      button = e.button
      shift = !!e.shiftKey
      drawingAtStart = orders?.drawing
      focusAtStart = button === 2 && e.ctrlKey && orders?.focusToken
        ? { token: orders.focusToken, at: field?.focusAt?.(p) } : undefined
      tokenAtStart = orders?.lineToken
      appendAtStart = orders?.appendToken
      dragging = button === 1
      if (orders && button === 0) {
        // 有计划时从空地按 Shift 拖动可直接追加进攻。点己方军标和显式框选仍增减选区。
        if (
          !orders.drawing &&
          !orders.proposal &&
          shift &&
          orders.quickStage &&
          !orders.box &&
          e.pointerType !== 'touch' &&
          field!.friendlyAt(p) === undefined
        )
          quick = orders.quickStage
        if (orders.drawing || quick) {
          mode = 'line'
          canvas.style.cursor = 'crosshair'
          trace(p)
        } else if (e.pointerType !== 'touch' || orders.box) mode = 'box'
      }
      if (button === 1) e.preventDefault()
      if (dragging) hover(null)
    },
    options,
  )
  canvas.addEventListener(
    'pointermove',
    (e) => {
      const p = position(e)
      const prev = pointers.get(e.pointerId)
      if (!prev) {
        if (!pointers.size) hover(p)
        return
      }
      if (mode === 'line') {
        if (e.buttons & 2) return cancelDrawing()
        if (e.shiftKey) lockAppend()
        trace(p)
        hover(p)
        pointers.set(e.pointerId, p)
        return
      }
      if (!dragging && distance(p, prev) < 5) return
      if (!dragging) hover(null)
      dragging = true
      pointers.set(e.pointerId, p)
      if (mode === 'box') {
        canvas.style.cursor = 'crosshair'
        field!.preview(bounds(p, e), [])
        return
      }
      canvas.style.cursor = 'grabbing'
      if (pointers.size === 1) camera.pan(p.x - prev.x, p.y - prev.y)
      else {
        const other = [...pointers.values()].find((q) => q !== p)!
        const a = midpoint(prev, other),
          b = midpoint(p, other)
        camera.zoom(distance(p, other) / Math.max(distance(prev, other), 1), a)
        camera.pan(b.x - a.x, b.y - a.y)
      }
      changed()
    },
    options,
  )
  function finish(e: PointerEvent) {
    if (!pointers.delete(e.pointerId)) return
    if (pointers.size) return
    const orders = field?.orders()
    const p = position(e)
    const additive = shift || !!e.shiftKey
    const moved = dragging || distance(start, p) >= 5
    if (e.type === 'pointerup' && orders?.drawing === drawingAtStart) {
      // 快速追加与右键集结没有显式画线模式，必须从按下时核对，不能落回普通点击。
      const later = additive || orders?.appending
      const stale = later ? appendAtStart !== orders?.appendToken : tokenAtStart !== orders?.lineToken
      // 集火核对原军、版本和按下时命中的格子。中途换 Ctrl 不得改发右键行军或画线。
      const focusClick = button === 2 && !moved && (focusAtStart || (e.ctrlKey && orders?.focusToken))
      if (focusClick && (!focusAtStart || !e.ctrlKey || focusAtStart.token !== orders?.focusToken ||
          focusAtStart.at !== field?.focusAt?.(p))) {
        clearPreview()
        orders?.staleFocus?.()
        return
      }
      if (!focusClick && (mode === 'line' || (button === 2 && !moved)) && stale) {
        clearPreview()
        orders?.staleLine?.()
        return
      }
      if (mode === 'line' && orders && (orders.drawing || (quick && quick === orders.quickStage))) {
        // 快速拖动可能只收到按下与松开。先补齐最后一段，再核对松手所在格。
        const target = trace(p)
        if (draft.length && !beyondLineLimit(draft, target)) orders.onDraw(draft.slice(), additive)
      } else if (mode === 'box' && moved && orders) {
        orders.onSelect(field!.boxed(bounds(p, e)), additive)
      } else if (!moved && button !== 1) {
        if (orders && button === 0 && additive) {
          const id = field!.friendlyAt(p)
          if (id !== undefined) orders.onSelect([id], true)
        } else click(p, button === 2, additive, button === 2 && !!e.ctrlKey)
      }
    }
    clearPreview()
    hover(e.type === 'pointerup' && e.pointerType === 'mouse' ? p : null)
  }
  // 画布已在指针抬起时处理触摸，阻止布局变化后浏览器再点击原位置的新按钮。
  canvas.addEventListener('touchend', e => {
    if (e.cancelable) e.preventDefault()
  }, { ...options, passive: false })
  canvas.addEventListener('pointerup', finish, options)
  canvas.addEventListener('pointercancel', finish, options)
  canvas.addEventListener('lostpointercapture', finish, options)
  canvas.addEventListener('pointerleave', () => hover(null), options)
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault()
      if (pointers.size) return
      const p = position(e)
      const delta = e.deltaY * (e.deltaMode === 0 ? 1 : e.deltaMode === 1 ? 16 : camera.height)
      camera.wheel(-delta * 0.0018, p)
      hover(p)
      changed()
    },
    { ...options, passive: false },
  )
  return Object.assign(() => controller.abort(), { interrupt })
}

export function arrowKeys(camera: Camera, changed: () => void) {
  const held = new Set<string>()
  const controller = new AbortController()
  const options = { signal: controller.signal }
  let frame = 0,
    last = 0
  const stop = () => {
    held.clear()
    cancelAnimationFrame(frame)
    frame = 0
  }
  function pan(now: number) {
    if (!held.size || document.querySelector('dialog[open]')) return stop()
    const speed = Math.min(42, now - last) * 0.72
    last = now
    camera.pan(
      (Number(held.has('ArrowLeft')) - Number(held.has('ArrowRight'))) * speed,
      (Number(held.has('ArrowUp')) - Number(held.has('ArrowDown'))) * speed,
    )
    changed()
    frame = requestAnimationFrame(pan)
  }
  window.addEventListener(
    'keydown',
    (e) => {
      if (
        !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key) ||
        e.defaultPrevented ||
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        e.isComposing ||
        document.querySelector('dialog[open]')
      )
        return
      if (
        e.target instanceof HTMLElement &&
        (e.target.isContentEditable ||
          e.target.closest('input,select,textarea,[role="textbox"],[role="slider"]'))
      )
        return
      e.preventDefault()
      held.add(e.key)
      if (!frame) {
        last = performance.now() - 16
        pan(performance.now())
      }
    },
    options,
  )
  window.addEventListener('keyup', (e) => held.delete(e.key), options)
  window.addEventListener('blur', stop, options)
  window.addEventListener('focusin', stop, options)
  return () => {
    stop()
    controller.abort()
  }
}
