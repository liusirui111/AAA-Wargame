import type { Point } from './ink'

// 统一以相邻格中心间距为地图单位，坐标换算、绘图和点选共享这一组参数。
export const STEP = 88
export const RADIUS = STEP / Math.sqrt(3)
export const PITCH = RADIUS * 1.5
export const MARGIN = STEP * 1.6

export function center(index: number, cols: number): Point {
  const row = Math.floor(index / cols)
  return { x: (index % cols + .5 + (row & 1) / 2) * STEP, y: RADIUS + row * PITCH }
}

export function extent(cols: number, rows: number) {
  return { w: STEP * (cols + .5), h: PITCH * (rows - 1) + 2 * RADIUS }
}

export function neighbors(index: number, cols: number, rows: number) {
  const row = Math.floor(index / cols)
  const col = index % cols
  const shift = row & 1
  return [
    [col + 1, row], [col + shift, row + 1], [col + shift - 1, row + 1],
    [col - 1, row], [col + shift - 1, row - 1], [col + shift, row - 1],
  ].map(([x, y]) => x < 0 || x >= cols || y < 0 || y >= rows ? -1 : y * cols + x)
}

export function pick(x: number, y: number, cols: number, rows: number): number | null {
  const row = Math.round((y - RADIUS) / PITCH)
  for (let r = Math.max(row - 1, 0); r <= Math.min(row + 1, rows - 1); r++) {
    const col = Math.floor(x / STEP - (r & 1) / 2)
    if (col < 0 || col >= cols) continue
    const idx = cols * r + col
    const p = center(idx, cols)
    if (Math.abs(y - p.y) + Math.abs(x - p.x) / Math.sqrt(3) <= RADIUS) return idx
  }
  return null
}

export function hex(path: Path2D, x: number, y: number, r: number) {
  const w = r * Math.sqrt(3) / 2
  path.moveTo(x, y - r)
  path.lineTo(x + w, y - r / 2)
  path.lineTo(x + w, y + r / 2)
  path.lineTo(x, y + r)
  path.lineTo(x - w, y + r / 2)
  path.lineTo(x - w, y - r / 2)
  path.closePath()
}

export function boundary(cols: number, rows: number, all = false): Path2D {
  const path = new Path2D()
  for (let i = 0; i < cols * rows; i++) {
    const p = center(i, cols)
    neighbors(i, cols, rows).forEach((j, k) => {
      if (j !== -1 && (!all || j < i)) return
      const a = (k - .5) * Math.PI / 3
      const b = a + Math.PI / 3
      path.moveTo(p.x + RADIUS * Math.cos(a), p.y + RADIUS * Math.sin(a))
      path.lineTo(p.x + RADIUS * Math.cos(b), p.y + RADIUS * Math.sin(b))
    })
  }
  return path
}
