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
  for (const site of sites) {
    const anchor = cam.cell(site.at)
    if (anchor.x < 0 || anchor.y < 0 || anchor.x >= cam.width || anchor.y >= cam.height) continue
    search: for (let ring = 0; ring < 10; ring++) {
      const radius = start + ring * (size * 0.74)
      const steps = 12 + 4 * ring
      for (let i = 0; i < steps; i++) {
        const a = i * 2 * Math.PI / steps
        const x = Math.round(anchor.x + Math.sin(a) * radius)
        const y = Math.round(anchor.y - Math.cos(a) * radius)
        if (x < margin || y < margin || x > cam.width - margin || y > cam.height - margin) continue
        if (avoid.some((b) => Math.abs(b.x - x) < b.w / 2 + margin && Math.abs(b.y - y) < b.h / 2 + margin)) continue
        const dx = anchor.x - x, dy = anchor.y - y
        // 引线止于军标外缘，不穿过本格番号与兵力条。
        const ratio = 1 - Math.min(cam.spacing * 0.38, 52) / Math.hypot(dx, dy)
        pins.push({ ...site, x, y, size, dx: Math.round(dx * ratio), dy: Math.round(dy * ratio) })
        avoid.push({ x, y, w: size, h: size })
        break search
      }
    }
  }
  return pins
}
