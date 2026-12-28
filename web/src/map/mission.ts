import type { Army, LineMode, State } from '../types.ts'
import { center, neighbors, STEP } from './geometry.ts'

// 只按地形计算行军距离，不让视野变化或敌军位置影响草案。
function distances(s: State, starts: number[]) {
  const steps = new Int32Array(s.cells.length).fill(-1)
  const queue: number[] = []
  function visit(at: number, step: number) {
    if (at < 0 || steps[at] !== -1 || s.cells[at].terrain === 'river') return
    steps[at] = step
    queue.push(at)
  }
  for (const at of starts) visit(at, 0)
  for (let i = 0; i < queue.length; i++) {
    const at = queue[i]
    for (const next of neighbors(at, s.width, s.height)) visit(next, steps[at] + 1)
  }
  return steps
}

function positions(s: State, a: Army) {
  if (s.winner || s.width * s.height !== s.cells.length) return []
  const ids = new Set(a.members)
  return s.units.filter((u) => u.side === a.side && ids.has(u.id) && u.hp > 0).map((u) => u.at)
}

function reserved(s: State, a: Army) {
  const taken = new Set<number>()
  for (const other of s.armies ?? []) {
    if (other.side !== a.side || other.id === a.id || other.mode === 'idle') continue
    const line = other.mode === 'attack' ? other.offensive : other.front
    for (const at of line ?? []) taken.add(at)
    for (const at of Object.values(other.targets ?? {})) taken.add(at)
  }
  return taken
}

export function missionGoals(s: State, a: Army, mode: LineMode): number[] {
  const units = positions(s, a)
  if (!units.length) return []
  const steps = distances(s, units)
  const goals = s.cells.flatMap((c, at) => (c.objective && steps[at] >= 0 ? [at] : []))
  const taken = reserved(s, a)
  const own = (at: number) => s.cells[at].owner === a.side
  // 用到最近未控制据点的路程衡量前沿程度，兼顾本军增援距离。
  const frontier =
    mode === 'defend'
      ? distances(
          s,
          goals.filter((at) => !own(at)),
        )
      : null
  const rank = (at: number) => {
    const secondary = own(at) !== (mode === 'defend')
    return Number(secondary) * 2 + Number(taken.has(at))
  }
  // 前沿加权最多相当于十格行程，避免半个战场外的据点把整军从本区调走。
  const cost = (at: number) => {
    const cell = s.cells[at]
    // 计分地图把中枢和高分城纳入推荐，避免调走距前线过远的集团军。
    const importance = s.victoryTarget ? Math.min(10, ((cell.vp || 1) - 1) * 1.5 + (cell.hq ? 4 : 0)) : 0
    return steps[at] + (frontier && own(at) && frontier[at] >= 0 ? 2 * Math.min(5, frontier[at]) : 0) - importance
  }
  return goals.sort((i, j) => rank(i) - rank(j) || cost(i) - cost(j) || steps[i] - steps[j] || i - j)
}

export function missionLine(
  s: State,
  a: Army,
  target: number,
  mode: LineMode,
  style: 'focus' | 'balanced' | 'wide',
): number[] {
  if (!Number.isInteger(target) || !s.cells[target] || s.cells[target].terrain === 'river') return []
  const units = positions(s, a)
  if (!units.length) return []
  const steps = distances(s, units)
  if (steps[target] < 0) return []
  if (style === 'focus' || units.length === 1) return [target]

  const origin = center(target, s.width)
  // 进攻延续原防线的出发方向，避免已突前的少数部队扭转整条线。
  const front = mode === 'attack' ? a.front?.filter((at) => steps[at] >= 0) : undefined
  function bearing(from: number[]) {
    let dx = 0,
      dy = 0
    for (const at of from) {
      const p = center(at, s.width)
      dx += origin.x - p.x
      dy += origin.y - p.y
    }
    return { dx, dy }
  }
  let { dx, dy } = bearing(front?.length ? front : units)
  if (Math.hypot(dx, dy) < 0.001 && front?.length) ({ dx, dy } = bearing(units))
  const length = Math.hypot(dx, dy)
  let fx = length < 0.001 ? 0 : dx / length
  let fy = length < 0.001 ? 1 : dy / length
  const bridge = s.cells[target].terrain === 'bridge'
  if (bridge) {
    // 两侧水格标出河道走向，斜向接近桥头时也沿河岸展开。
    const ring = neighbors(target, s.width, s.height)
    for (let i = 0; i < 3; i++) {
      if (s.cells[ring[i]]?.terrain !== 'river' || s.cells[ring[i + 3]]?.terrain !== 'river') continue
      const p = center(ring[i], s.width)
      const nx = (origin.y - p.y) / STEP,
        ny = (p.x - origin.x) / STEP
      const sign = nx * fx + ny * fy < 0 ? -1 : 1
      fx = sign * nx
      fy = sign * ny
      break
    }
  }
  const taken = reserved(s, a)
  const used = new Set([target])
  const radius = style === 'balanced' ? 1 : Math.min(4, Math.ceil(units.length / 2))

  // 沿接敌方向的法线逐格展开。限制纵深与侧向进度，遇河岸或边界就缩短。
  function wing(sign: number) {
    const cells: number[] = []
    let tip = target,
      span = 0
    for (let i = 1; i <= radius; i++) {
      let best = -1,
        score = Infinity,
        nextSpan = span
      for (const at of neighbors(tip, s.width, s.height)) {
        if (at < 0 || steps[at] < 0 || used.has(at) || taken.has(at)) continue
        if (s.cells[at].terrain === 'bridge') continue
        const p = center(at, s.width)
        const x = (p.x - origin.x) / STEP,
          y = (p.y - origin.y) / STEP
        const lateral = sign * (x * fy - y * fx)
        const depth = x * fx + y * fy
        if (lateral - span < 0.35 || Math.abs(depth) > 1.05) continue
        // 桥头攻向对岸，守在来路一侧，不让两翼分居两岸。
        if (bridge && (mode === 'attack' ? depth : -depth) < -0.001) continue
        const error = (i - lateral) ** 2 + depth ** 2
        if (error < score) {
          best = at
          score = error
          nextSpan = lateral
        }
      }
      if (best < 0) break
      cells.push(best)
      used.add(best)
      tip = best
      span = nextSpan
    }
    return cells
  }
  // 一翼受阻时另一翼最多多出一格，使据点仍处于线的中部。
  const left = wing(-1),
    right = wing(1)
  const limit = Math.min(left.length, right.length) + 1
  return [...left.slice(0, limit).reverse(), target, ...right.slice(0, limit)]
}
