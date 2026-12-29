import { center, extent, pick, STEP } from './geometry.ts'
import { clamp, type Point } from './ink.ts'
import type { Scenario } from '../types'

// 相机坐标始终使用 CSS 像素，设备像素比只参与贴图和画布分辨率的计算。
export class Camera {
  x = 0
  y = 0
  scale = 1
  fit = 1
  width = 0
  height = 0
  cols = 0
  rows = 0
  private impulse = 0
  private anchor = { x: 0, y: 0 }
  private lastTime = 0

  get spacing() { return STEP * this.scale }

  get zoomOutRatio() { return Math.min(1, Math.exp(this.impulse)) }

  viewpoint() {
    const center = this.world({ x: this.width / 2, y: this.height / 2 })
    return { ...center, zoom: this.scale / this.fit }
  }

  restore(view: ReturnType<Camera['viewpoint']>) {
    // 和窗口缩放使用同一比例，侧栏开合后仍对准原来的地理位置。
    this.scale = Math.min(view.zoom * this.fit, this.maxScale)
    this.centerOn(view)
  }

  viewport() {
    const { w, h } = extent(this.cols, this.rows)
    const x = clamp(-this.x / (w * this.scale), 0, 1)
    const y = clamp(-this.y / (h * this.scale), 0, 1)
    const right = clamp((this.width - this.x) / (w * this.scale), 0, 1)
    const bottom = clamp((this.height - this.y) / (h * this.scale), 0, 1)
    return { x, y, width: right - x, height: bottom - y }
  }

  openBattle(s: Scenario) {
    if (s.width < 40) return
    if (s.theater === 'east') {
      // 贡宾嫩是两座北线中枢之间的公开地标。开局取景不依赖部队位置或视野。
      const at = s.cells.findIndex(cell => cell.objective && cell.name === '贡宾嫩')
      if (at >= 0) {
        this.scale = Math.max(this.fit, this.width / (STEP * 21))
        this.centerOn(center(at, this.cols))
        return
      }
    }
    const { w, h } = extent(this.cols, this.rows)
    let target = { x: w / 2, y: h / 2 }, best = STEP * 7
    s.cells.forEach((cell, i) => {
      if (!cell.objective) return
      const p = center(i, this.cols)
      const d = Math.hypot(p.x - w / 2, p.y - h / 2) + (cell.owner ? STEP * 2 : 0)
      if (d < best) {
        best = d
        target = p
      }
    })
    this.scale = Math.max(this.fit, this.width / (STEP * 21))
    this.centerOn(target)
  }

  resize(width: number, height: number, cols: number, rows: number) {
    const reset = this.cols !== cols || this.rows !== rows
    const midpoint = this.world({ x: this.width / 2, y: this.height / 2 })
    const zoom = this.scale / this.fit
    this.width = width
    this.height = height
    this.cols = cols
    this.rows = rows
    const { w, h } = extent(cols, rows)
    this.fit = Math.min((width - Math.min(24, width * .05)) / w, (height - Math.min(40, height * .08)) / h)
    if (reset) this.reset()
    else {
      this.scale = Math.min(this.fit * zoom, this.maxScale)
      this.centerOn(midpoint)
    }
  }

  reset() {
    this.stopZoom()
    const { w, h } = extent(this.cols, this.rows)
    this.scale = this.fit
    this.centerOn({ x: w / 2, y: h / 2 })
  }

  centerOn(point: Point) {
    this.stopZoom()
    this.x = this.width / 2 - point.x * this.scale
    this.y = this.height / 2 - point.y * this.scale
  }

  pan(dx: number, dy: number) {
    const { w, h } = extent(this.cols, this.rows)
    this.x = clamp(this.x + dx, this.width / 2 - w * this.scale, this.width / 2)
    this.y = clamp(this.y + dy, this.height / 2 - h * this.scale, this.height / 2)
  }

  zoom(factor: number, anchor = { x: this.width / 2, y: this.height / 2 }) {
    const before = this.world(anchor)
    this.scale = clamp(this.scale * factor, this.cols >= 40 ? this.fit : this.fit * .68, this.maxScale)
    if (this.scale === this.fit && this.cols >= 40) return this.reset()
    this.pan(anchor.x - this.x - before.x * this.scale, anchor.y - this.y - before.y * this.scale)
  }

  private get maxScale() { return Math.max(2.15, this.fit * 2, this.width / (STEP * 10)) }

  stopZoom() { this.impulse = 0 }

  wheel(delta: number, anchor: Point) {
    this.anchor = anchor
    this.lastTime = performance.now()
    if (delta * this.impulse < 0) this.stopZoom()
    this.impulse = clamp(this.impulse + delta, -2, 2)
    this.advance(this.lastTime + 12)
  }

  advance(now: number) {
    if (!this.impulse) return false
    const part = this.impulse * (1 - Math.exp(-Math.max(1, now - this.lastTime) / 52))
    this.lastTime = now
    this.impulse -= part
    this.zoom(Math.exp(part), this.anchor)
    if (Math.abs(this.impulse) < .001) this.stopZoom()
    return this.impulse !== 0
  }

  screen(p: Point) {
    return { x: this.x + p.x * this.scale, y: this.y + p.y * this.scale }
  }

  cell(i: number) { return this.screen(center(i, this.cols)) }

  world(p: Point) {
    return { x: (p.x - this.x) / this.scale, y: (p.y - this.y) / this.scale }
  }

  hit(p: Point) {
    const { x, y } = this.world(p)
    return pick(x, y, this.cols, this.rows)
  }
}
