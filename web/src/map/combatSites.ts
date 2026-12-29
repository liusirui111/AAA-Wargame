import type { BattleInfo, Side, State, Unit } from '../types'
import type { Camera } from './camera'
import type { LabelBox } from './strategicNames'

export function sectorsOfFire(s: State, side: Side) {
  const targets = new Map<number, { unit: Unit; fire: BattleInfo }[]>()
  for (const fire of s.battles ?? []) {
    const unit = s.units.find((u) => u.side === side && u.id === fire.unitId)
    if (!unit || !s.visible?.[fire.at]) continue
    const shooters = targets.get(fire.at) ?? []
    shooters.push({ unit, fire })
    targets.set(fire.at, shooters)
  }
  return [...targets.entries()].sort((a, b) => b[1].length - a[1].length || a[0] - b[0])
}

export type Volley = {
  key: string
  at: number
  minute: number
  reports: NonNullable<State['events']>
}

// 只使用服务端下发的本方计算记录。同一分钟同一落点的直射归在一起，不按附近敌军推断来火。
export function combatRounds(s: State) {
  const rounds = new Map<string, Volley>()
  for (const event of s.events ?? []) {
    const { at, minute, calc } = event
    if (at == null || !calc?.trim()) continue
    const key = minute + '/' + at
    const round: Volley = rounds.get(key) ?? { key, at, minute, reports: [] }
    round.reports.push(event)
    rounds.set(key, round)
  }
  return [...rounds.values()].reverse()
}

export function roundsAt(rounds: Volley[], at: number, pinned?: Volley) {
  const local = rounds.filter((r) => r.at === at)
  if (pinned?.at === at && !local.some((r) => r.key === pinned.key)) local.push(pinned)
  return local
}

export function fireKind(event: Volley['reports'][number]) {
  if (event.from == null) return 'hit'
  return event.calc?.startsWith('区域炮击') ? 'barrage' : 'direct'
}

export type CombatSite = {
  at: number
  count: number
  kind: 'active' | ReturnType<typeof fireKind>
  minute?: number
  until?: number
}

// 当前接战优先。高速推进时覆盖相邻快照间的齐射，暂停后短暂提示也按真实时间消退。
export function combatSites(s: State, side: Side, now: number, previous: CombatSite[] = [], previousMinute?: number) {
  const sites = new Map<number, CombatSite>()
  for (const [at, group] of sectorsOfFire(s, side)) {
    sites.set(at, { at, count: group.length, kind: 'active' })
  }
  for (const { at, minute, reports } of combatRounds(s)) {
    if (s.minute - minute > 64 || !s.visible?.[at] || sites.has(at)) continue
    const last = previous.find((p) => p.at === at && p.minute === minute)
    // 已由交火标记覆盖的旧战报、重新进入视野的旧格，不再触发提示。
    if (!last && previousMinute != null && minute <= previousMinute) continue
    const kind = reports.some((r) => fireKind(r) === 'barrage') ? 'barrage' : fireKind(reports[0])
    sites.set(at, { at, count: 0, kind, minute, until: last?.until ?? now + 5000 })
  }
  return [...sites.values()]
}

export type CombatPin = CombatSite & {
  x: number; y: number; size: number; dx: number; dy: number
}

// 以真实六角格为锚点，优先使用上方的近邻空位。密集交战时逐圈外移，不合并不同落点。
export function projectCombat(cam: Camera, sites: CombatSite[], avoid: LabelBox[]): CombatPin[] {
  const pins: CombatPin[] = []
  const size = cam.spacing < 26 ? 18 : cam.spacing < 50 ? 22 : 26
  const margin = size / 2 + 2
  const start = Math.min(cam.spacing, 150) * 0.47 + margin
  const rim = Math.min(cam.spacing * 0.38, 52)
  function place(site: CombatSite, x: number, y: number, dx: number, dy: number) {
    // 引线止于军标外缘，不穿过本格番号与兵力条。
    const ratio = 1 - rim / Math.hypot(dx, dy)
    pins.push({ ...site, x, y, size, dx: Math.round(dx * ratio), dy: Math.round(dy * ratio) })
    avoid.push({ x, y, w: size, h: size })
  }
  nextSite: for (const site of sites) {
    const anchor = cam.cell(site.at)
    if (anchor.x < 0 || anchor.y < 0 || anchor.x >= cam.width || anchor.y >= cam.height) continue
    for (let ring = 0; ring < 10; ring++) {
      const radius = start + ring * (size * 0.74)
      const steps = 12 + 4 * ring
      for (let i = 0; i < steps; i++) {
        const a = i * 2 * Math.PI / steps
        const x = Math.round(anchor.x + Math.sin(a) * radius)
        const y = Math.round(anchor.y - Math.cos(a) * radius)
        if (x < margin || y < margin || x > cam.width - margin || y > cam.height - margin) continue
        if (avoid.some((b) => Math.abs(b.x - x) < b.w / 2 + margin && Math.abs(b.y - y) < b.h / 2 + margin)) continue
        place(site, x, y, anchor.x - x, anchor.y - y)
        continue nextSite
      }
    }
    // 近邻被占满时，只在障碍边界、视口边界和锚点所在行找空档，搜索量与屏幕分辨率无关。
    const right = Math.floor(cam.width - margin), bottom = Math.floor(cam.height - margin)
    const rows = new Set([margin, bottom, Math.round(anchor.y)])
    const blocks = [...avoid, { ...anchor, w: 2 * rim, h: 2 * rim }].map(b => {
      const halfW = b.w / 2 + margin, halfH = b.h / 2 + margin
      const top = Math.floor(b.y - halfH), end = Math.ceil(b.y + halfH)
      rows.add(top)
      rows.add(end)
      return { left: Math.floor(b.x - halfW), right: Math.ceil(b.x + halfW), top, end }
    }).sort((a, b) => a.left - b.left)
    let nearest = Infinity, bestX = 0, bestY = 0
    for (const y of rows) {
      const dy = y - anchor.y
      if (y < margin || y > bottom || dy * dy >= nearest) continue
      // 按左边缘合并当前行的禁放区间，每个空档只检查横向最接近锚点的整数位置。
      let left = margin
      for (let j = 0; j <= blocks.length && left <= right; j++) {
        const block = blocks[j]
        if (block && (y <= block.top || y >= block.end || block.right <= left)) continue
        const last = block ? Math.min(right, block.left) : right
        if (left <= last) {
          const x = Math.max(left, Math.min(last, Math.round(anchor.x)))
          const distance = (x - anchor.x) ** 2 + dy * dy
          if (distance < nearest) {
            nearest = distance
            bestX = x
            bestY = y
          }
          if (last >= anchor.x) break
        }
        if (block) left = block.right
      }
    }
    if (nearest < Infinity) place(site, bestX, bestY, anchor.x - bestX, anchor.y - bestY)
  }
  return pins
}
