export type Pen = CanvasRenderingContext2D
export type Point = { x: number; y: number }
export const TAU = Math.PI * 2
export const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max))

// 每块地形独立取种，局部改图不会让远处树木和建筑跳动。
export function seeded(seed: number) {
  let n = (seed ^ 0x5bd1e995) >>> 0
  return () => {
    n = Math.imul(n ^ (n >>> 15), 0x735a2d97) + 0x9e3779b9 | 0
    return ((n ^ (n >>> 13)) >>> 0) / 4294967296
  }
}

export function line(c: Pen, path: Path2D, color: string, width: number) {
  c.lineWidth = width
  c.strokeStyle = color
  c.stroke(path)
}

export function dot(c: Pen, x: number, y: number, r: number, color: string) {
  c.fillStyle = color
  c.beginPath()
  c.arc(x, y, r, 0, TAU)
  c.fill()
}

export function wash(c: Pen, x: number, y: number, r: number, color: string, opacity: number) {
  const gradient = c.createRadialGradient(x, y, 0, x, y, r)
  gradient.addColorStop(0, color)
  gradient.addColorStop(0.58, color + 'be')
  gradient.addColorStop(1, color + '00')
  c.save()
  c.globalAlpha = opacity
  c.fillStyle = gradient
  c.fillRect(x - r, y - r, r * 2, r * 2)
  c.restore()
}

export function grain(c: Pen, seed: number) {
  const tile = document.createElement('canvas')
  tile.width = tile.height = 320
  const pen = tile.getContext('2d')!
  const texture = pen.createImageData(tile.width, tile.height)
  const rng = seeded(seed)
  for (let i = 0; i < texture.data.length; i += 4) {
    const light = rng() > 0.51
    texture.data[i] = light ? 255 : 50
    texture.data[i + 1] = light ? 250 : 35
    texture.data[i + 2] = light ? 219 : 24
    texture.data[i + 3] = Math.floor(rng() * (light ? 41 : 17))
  }
  pen.putImageData(texture, 0, 0)
  c.save()
  c.resetTransform()
  c.fillStyle = c.createPattern(tile, 'repeat')!
  c.fillRect(0, 0, c.canvas.width, c.canvas.height)
  c.restore()
}
