import { sheet } from './cartography.ts'
import { center, extent, STEP } from './geometry.ts'
import { clamp, seeded, type Pen } from './ink.ts'

const pad = STEP

// 在地图坐标里固定水彩颗粒和斜线，平移缩放时不会贴着屏幕滑动。
export class Fog {
  private pen: Pen
  private image: ImageData
  private density: Uint8Array
  private mask: boolean[] = []
  private sample: number
  private clear: Float32Array

  private cols: number

  constructor(cols: number, rows: number) {
    this.cols = cols
    const { w, h } = extent(cols, rows)
    const sample = (this.sample = Math.max(3, Math.ceil(Math.max(w, h) / 1300)))
    this.pen = sheet((w + 2 * pad) / sample, (h + 2 * pad) / sample)
    const { width, height } = this.pen.canvas
    this.image = this.pen.createImageData(width, height)
    this.density = new Uint8Array(width * height)
    this.clear = new Float32Array(width * height)
    const rng = seeded(906)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x
        const stroke = Math.sin(x * 0.13 + y * 0.07) + 0.55 * Math.sin(y * 0.31 - x * 0.16)
        const grain = rng() * 11
        const hatch = (x + y + Math.floor(stroke + 2)) % 6 === 0 ? 7 : 0
        const edge = Math.min(x, y, width - x, height - y) * sample
        this.image.data[i * 4] = 28 + grain + stroke * 2
        this.image.data[i * 4 + 1] = 46 + grain + stroke * 2
        this.image.data[i * 4 + 2] = 63 + grain + stroke * 2
        this.density[i] = (118 + stroke * 4 + hatch + grain) * clamp(edge / pad, 0, 1)
      }
    }
  }

  update(visible: boolean[]) {
    if (this.mask.length === visible.length && visible.every((value, i) => this.mask[i] === value)) return
    this.mask = visible.slice()
    const { width, height, data } = this.image
    const { sample, clear } = this
    clear.fill(0)
    const radius = (STEP * 0.81) / sample
    const unit = (sample * 2) / STEP
    // 相邻格的透明度平滑叠加，保留孤立的隐蔽格，实际可见性只读服务端数组。
    visible.forEach((seen, i) => {
      if (!seen) return
      const p = center(i, this.cols)
      const cx = (p.x + pad) / sample - 0.5,
        cy = (p.y + pad) / sample - 0.5
      for (let y = Math.floor(cy - radius); y <= cy + radius; y++) {
        for (let x = Math.floor(cx - radius); x <= cx + radius; x++) {
          // 到真实六角边界的归一化距离。共边处两侧各贡献一半，留白不穿透暗格格心。
          const dx = Math.abs(x - cx),
            dy = Math.abs(y - cy)
          const d = Math.max(dx, 0.5 * dx + 0.8660254 * dy) * unit
          if (d < 1.39) clear[y * width + x] += Math.min(1, (1.39 - d) / 0.78)
        }
      }
    })
    for (let i = 0; i < clear.length; i++) {
      const t = clamp(clear[i], 0, 1)
      data[i * 4 + 3] = this.density[i] * (1 - t * t * (3 - 2 * t))
    }
    this.pen.putImageData(this.image, 0, 0)
  }

  draw(c: Pen) {
    const { width, height } = this.image
    c.drawImage(this.pen.canvas, -pad, -pad, width * this.sample, height * this.sample)
  }
}
