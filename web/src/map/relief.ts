import type { Scenario } from '../types'
import { center, extent, STEP } from './geometry.ts'
import { clamp, line, seeded, TAU, type Pen } from './ink.ts'

// 相邻的山峰叠加在同一张高程图上，等高线可以沿鞍部跨越六角格。
export function relief(s: Scenario) {
  if (!s.cells.some((cell) => cell.terrain === 'hill')) return
  const { w, h } = extent(s.width, s.height)
  // 高程只在地形变化时采样一次，大图不保留逐格矢量描边。
  const step = Math.max(3, Math.ceil(Math.max(w, h) / 1560))
  const cols = Math.ceil((w + STEP * 2) / step)
  const rows = Math.ceil((h + STEP * 2) / step)
  const z = new Float32Array(cols * rows)

  function peak(cx: number, cy: number, size: number, amplitude: number, angle: number) {
    const cos = Math.cos(angle),
      sin = Math.sin(angle)
    const reach = Math.ceil((size * 2) / step)
    const x0 = Math.round(cx / step),
      y0 = Math.round(cy / step)
    for (let y = Math.max(0, y0 - reach); y <= Math.min(rows - 1, y0 + reach); y++) {
      for (let x = Math.max(0, x0 - reach); x <= Math.min(cols - 1, x0 + reach); x++) {
        const dx = (x * step - cx) / size,
          dy = (y * step - cy) / size
        const u = dx * cos - dy * sin,
          v = (dy * cos + dx * sin) * 1.36
        const d = u * u + v * v
        if (d < 4) {
          const h = 1 - d * 0.25
          z[y * cols + x] += amplitude * h * h * h * h
        }
      }
    }
  }

  s.cells.forEach((cell, i) => {
    if (cell.terrain !== 'hill') return
    const { x, y } = center(i, s.width)
    const rng = seeded(211 + i)
    const angle = rng() * TAU
    const cx = x + STEP + (rng() - 0.5) * 26,
      cy = y + STEP + (rng() - 0.5) * 26
    peak(cx, cy, 53 + rng() * 9, 0.54 + rng() * 0.34, angle)
    // 主峰与两条偏心支脊叠加，避开同心圆状的规则山包。
    for (let k = -1; k <= 1; k++) {
      const a = angle + rng() - 0.5
      peak(cx + k * 22 * Math.cos(a), cy - k * 22 * Math.sin(a), 22 + rng() * 13, 0.24 + rng() * 0.32, a)
    }
    for (let k = 0; k < 7; k++) {
      const a = rng() * TAU,
        r = 16 + rng() * 30
      peak(
        x + STEP + r * Math.cos(a),
        y + STEP + r * Math.sin(a),
        12 + rng() * 19,
        0.09 + rng() * 0.27,
        rng() * TAU,
      )
    }
  })

  const shade = document.createElement('canvas')
  shade.width = cols
  shade.height = rows
  const pen = shade.getContext('2d')!
  const pixels = pen.createImageData(cols, rows)
  for (let y = 1; y < rows - 1; y++) {
    for (let x = 1; x < cols - 1; x++) {
      const i = y * cols + x
      const a = z[i],
        b = z[i + 1],
        d = z[i + cols],
        e = z[i + cols + 1]
      const high = Math.max(a, b, d, e)
      if (high < 0.01) continue
      // 西北侧受光，东南坡加深褐色。高差较小时保留原来的纸面。
      const dx = ((b - z[i - 1]) * 6) / step,
        dy = ((d - z[i - cols]) * 6) / step
      const light = clamp((dx * 0.82 + dy) * 1.29, -1, 1)
      const sun = Math.max(0, light),
        shadow = Math.max(0, -light)
      const j = i * 4
      pixels.data[j] = 194 + 65 * sun - 83 * shadow
      pixels.data[j + 1] = 155 + 86 * sun - 73 * shadow
      pixels.data[j + 2] = 98 + 87 * sun - 39 * shadow
      pixels.data[j + 3] = Math.min(185, a * 86 + Math.abs(light) * 121)
    }
  }
  pen.putImageData(pixels, 0, 0)
  return (c: Pen, left: number, top: number, width: number, height: number, scale: number) => {
    c.save()
    c.translate(-STEP, -STEP)
    c.drawImage(shade, -step / 2, -step / 2, cols * step, rows * step)
    if (scale >= 0.43) {
      const x0 = Math.max(1, Math.floor((left + STEP) / step) - 1)
      const y0 = Math.max(1, Math.floor((top + STEP) / step) - 1)
      const x1 = Math.min(cols - 1, Math.ceil((left + STEP + width) / step) + 1)
      const y1 = Math.min(rows - 1, Math.ceil((top + STEP + height) / step) + 1)
      contours(c, z, cols, step, x0, y0, x1, y1)
    }
    c.restore()
  }
}

// 只为当前窗口内的山坡插值画线，远景仅采样晕渲图。
function contours(
  c: Pen,
  z: Float32Array,
  cols: number,
  step: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
) {
  const contours = [new Path2D(), new Path2D()]
  const interval = 0.26
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = y * cols + x
      const a = z[i],
        b = z[i + 1],
        d = z[i + cols],
        e = z[i + cols + 1]
      const high = Math.max(a, b, d, e)
      if (high < interval) continue
      const low = Math.min(a, b, d, e)
      for (let k = Math.floor(low / interval) + 1; k * interval <= high; k++) {
        const path = contours[Number(k % 3 === 1)]
        const t = k * interval
        let first = true
        function cross(px: number, py: number) {
          if (first) path.moveTo(px * step, py * step)
          else path.lineTo(px * step, py * step)
          first = !first
        }
        if (a >= t !== b >= t) cross(x + (t - a) / (b - a), y)
        if (b >= t !== e >= t) cross(x + 1, y + (t - b) / (e - b))
        if (e >= t !== d >= t) cross(x + (t - d) / (e - d), y + 1)
        if (d >= t !== a >= t) cross(x, y + (t - a) / (d - a))
      }
    }
  }
  line(c, contours[0], '#83583060', 0.94)
  line(c, contours[1], '#73422a77', 1.26)
}
