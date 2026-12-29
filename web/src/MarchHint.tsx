import { kinds } from './common'
import { marchMinutes } from './march'
import { distance } from './map/observation'
import type { Side, State } from './types'
import './MarchHint.css'

type Props = { state: State; side: Side; selectedId: string; at: number }

// 只在地图边缘按障碍边界选位，优先保留原位，不改动气泡和相机坐标。
function freeEdge(box: DOMRect, frame: DOMRect, obstacles: DOMRect[]) {
  const { width, height } = box
  const gap = 3
  const left = frame.left + gap, right = frame.right - width - gap
  const top = frame.top + gap, bottom = frame.bottom - height - gap
  let best: DOMRect | null = null, loss = Infinity
  function test(x: number, y: number) {
    if (x < left || x > right || y < top || y > bottom) return
    const cost = (x - box.x) ** 2 + 2.25 * (y - box.y) ** 2
    if (cost >= loss || obstacles.some(b =>
      x < b.right + gap && x + width > b.left - gap &&
      y < b.bottom + gap && y + height > b.top - gap
    )) return
    loss = cost
    best = new DOMRect(x, y, width, height)
  }
  test(box.x, box.y)
  if (!loss) return box
  for (const x of [left, right]) {
    test(x, top)
    test(x, bottom)
    for (const b of obstacles) {
      test(x, b.bottom + gap)
      test(x, b.top - height - gap)
    }
  }
  for (const y of [top, bottom]) {
    for (const b of obstacles) {
      test(b.right + gap, y)
      test(b.left - width - gap, y)
    }
  }
  return best
}

// 挂载时订阅尺寸和气泡坐标变化，战场时钟刷新时不重新量取布局。
export function avoidPins(card: HTMLDivElement | null) {
  let hint: HTMLElement | null = null
  const host = card?.closest('.map-frame')
  const pins = host?.querySelector('.combat-pins')
  if (!card || !host || !pins) return
  let help: HTMLElement | null = null
  let dx = 0, dy = 0, hx = 0, hy = 0
  const reset = () => {
    dx = dy = hx = hy = 0
    card.style.translate = ''
    card.style.visibility = ''
    if (hint) hint.style.translate = hint.style.visibility = ''
    if (help) help.style.visibility = ''
  }
  const place = () => {
    // 地块卡片在取消选兵时可以继续存在，只更新其子元素的订阅。
    const current = card.querySelector<HTMLElement>('.march-hint')
    if (current !== hint) {
      if (hint) resize.unobserve(hint)
      hint = current
      hx = hy = 0
      if (hint) resize.observe(hint)
    }
    const labelNode = host.querySelector<HTMLElement>('.preview-mini-hint')
    if (labelNode !== help) {
      if (help) resize.unobserve(help)
      help = labelNode
      if (help) resize.observe(help)
    }
    if (!pins.childElementCount) return reset()
    const frame = host.getBoundingClientRect()
    const bubbles = Array.from(pins.querySelectorAll('.combat-pin'), el => el.getBoundingClientRect()).filter(b => b.width && b.height)
    const obstacles = Array.from(host.querySelectorAll(
      '.preview-tools, .preview-map-dock, .pause-tag, .wide-score, .sighting, .preview-legend',
    ), el => el.getBoundingClientRect()).filter(b => b.width && b.height)
    obstacles.push(...bubbles)
    // 键盘定位后小图说明可能仍在地图上方，仅在与气泡重叠时收起。
    const label = help?.getBoundingClientRect()
    const hideLabel = label && label.width && bubbles.some(b =>
      b.left < label.right && b.right > label.left && b.top < label.bottom && b.bottom > label.top
    )
    if (label?.width && !hideLabel) obstacles.push(label)
    // 先读后写。从当前矩形还原初始位置，避免先清除样式再触发同步布局。
    const original = card.getBoundingClientRect()
    original.x -= dx
    original.y -= dy
    const next = freeEdge(original, frame, obstacles)
    const before = hint && getComputedStyle(hint).position === 'absolute' ? hint.getBoundingClientRect() : null
    if (help) help.style.visibility = hideLabel ? 'hidden' : ''
    // 空间不足时隐去提示并保留尺寸，气泡移走后可自动恢复。
    if (!next) {
      card.style.visibility = 'hidden'
      return
    }
    if (before) {
      before.x -= dx + hx
      before.y -= dy + hy
    }
    dx = next.x - original.x
    dy = next.y - original.y
    // 矮屏的行军参考独立悬挂，扣除父卡片的位移，保留原有横向对齐方式。
    const after = before && freeEdge(before, frame, [...obstacles, next])
    hx = before && after ? after.x - before.x - dx : 0
    hy = before && after ? after.y - before.y - dy : 0
    card.style.translate = dx || dy ? `${dx}px ${dy}px` : ''
    if (hint) hint.style.translate = hx || hy ? `${hx}px ${hy}px` : ''
    if (hint) hint.style.visibility = before && !after ? 'hidden' : ''
    card.style.visibility = ''
  }
  const resize = new ResizeObserver(place)
  for (const el of [host, card, ...host.querySelectorAll('.preview-tools, .preview-map-dock')]) resize.observe(el)
  const changes = new MutationObserver(place)
  changes.observe(pins, { childList: true, subtree: true, attributeFilter: ['style'] })
  changes.observe(host, { childList: true })
  changes.observe(card, { childList: true })
  return () => {
    changes.disconnect()
    resize.disconnect()
    reset()
  }
}


// 只按所选己方部队的实际格与相邻格计算整格耗时，不查询目标占位、路线或剩余进度。
export function MarchHint({ state, side, selectedId, at }: Props) {
  const to = state.cells[at]
  if (!to || to.sea || to.terrain === 'river') return null
  const unit = state.units.find((u) => u.id === selectedId && u.side === side)
  if (!unit || distance(unit.at, at, state.width) !== 1) return null
  const from = state.cells[unit.at]
  const road = from.road && to.road ? '连续道路' : from.road ? '仅起点有路' : to.road ? '仅终点有路' : '无道路'
  return (
    <small className="march-hint">
      整格基础耗时 · {road}
      <br />
      {(['infantry', 'cavalry', 'artillery'] as const).map((kind) => (
        <b key={kind} data-selected={unit.kind === kind}>
          {kinds[kind][0]}{marchMinutes(kind, to, from)}
        </b>
      ))}
      分钟
    </small>
  )
}
