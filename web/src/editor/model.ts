import type { Cell, Kind, Scenario, Side, Terrain, Unit } from '../types'
import { neighbors } from '../map/geometry.ts'

export const terrains = {
  plain: '平原', forest: '森林', hill: '丘陵', river: '河流',
  bridge: '桥梁', town: '城镇', trench: '战壕',
} satisfies Record<Terrain, string>
export const forces = { blue: '协约国', red: '同盟国' } satisfies Record<Side, string>
const easternForces = { blue: '俄军', red: '德奥联军' } satisfies Record<Side, string>
export const redNations = { germany: '德军', austria: '奥匈军' }
type RedNation = keyof typeof redNations
export function hasNations(s: Scenario) {
  return s.theater === 'east' && (s.units.some(u => u.nation) || s.cells.some(c => c.nation))
}

function validNation(side: unknown, nation: unknown): nation is string {
  return side === 'blue' ? nation === 'russia' : side === 'red' && (nation === 'germany' || nation === 'austria')
}

function nationFor(s: Scenario, at: number, side: Side, redNation?: RedNation) {
  if (!hasNations(s)) return undefined
  if (side === 'blue') return 'russia'
  return redNation ?? (s.cells[at].nation === 'austria' ? 'austria' : 'germany')
}
const sides = ['blue', 'red'] as const
export const kinds = { infantry: '步兵', cavalry: '骑兵', artillery: '炮兵' } satisfies Record<Kind, string>
export const maxUnits = 64
export const maxPointValue = 20
export const mapNameLimit = 32
export const placeNameLimit = 20
export const extent = { minWidth: 8, maxWidth: 96, minHeight: 6, maxHeight: 64, defaultWidth: 84, defaultHeight: 54 }
export const widthRange = `${extent.minWidth} 至 ${extent.maxWidth}`
export const heightRange = `${extent.minHeight} 至 ${extent.maxHeight}`
export const dimensionMessage = `列数须为 ${widthRange}，行数须为 ${heightRange}，均为整数。`

export type Brush =
  | { type: 'terrain'; terrain: Terrain; sea?: true }
  | { type: 'road'; enabled: boolean }
  | { type: 'objective'; owner: Side | '' | null; vp?: number; hq?: boolean; townLevel?: 1 | 2 | 3 | null; redNation?: RedNation }
  | { type: 'unit'; side: Side; kind: Kind; redNation?: RedNation }
  | { type: 'removeUnit' }
  | { type: 'name'; name: string }

export type Tool = Brush | { type: 'objectiveSettings' }

type Result = { scenario: Scenario } | { message: string }

export function blankMap(name: string, width = extent.defaultWidth, height = extent.defaultHeight): Scenario {
  return { name, width, height, cells: Array.from({ length: width * height }, () => ({ terrain: 'plain' })), units: [] }
}

export function factionNames(s: Scenario) {
  return s.theater === 'east' ? easternForces : forces
}

export function townLevel(cell: Cell) {
  return cell.townLevel ?? (cell.hq || (cell.vp ?? 0) >= 4 ? 3 : cell.vp === 3 ? 2 : 1)
}

function validLevel(level: unknown): level is 1 | 2 | 3 {
  return level === 1 || level === 2 || level === 3
}

export function describeCell(s: Scenario, at: number) {
  const cell = s.cells[at]
  const unit = s.units.find(u => u.at === at)
  const owner = cell.nation === 'austria' || cell.nation === 'germany' ? redNations[cell.nation] : cell.owner ? factionNames(s)[cell.owner] : '中立'
  return [
    cell.name, cell.sea ? '海面' : terrains[cell.terrain], cell.road && '道路', cell.objective && owner + '据点',
    cell.objective && s.victoryTarget && (cell.vp || 1) + ' 分', cell.hq && '战略中枢',
    cell.objective && cell.terrain === 'town' && townLevel(cell) + ' 级城镇',
    unit && kinds[unit.kind] + ' · ' + unit.name,
  ].filter(Boolean).join(' / ')
}

function deploy(s: Scenario, at: number, side: Side, kind: Kind, redNation?: RedNation): Unit {
  const nation = nationFor(s, at, side, redNation)
  const label = nation && nation !== 'russia' ? redNations[nation] : factionNames(s)[side]
  const prefix = side === 'blue' ? 'b' : 'r'
  let n = 1
  while (s.units.some(u => u.id === prefix + n || (u.side === side && u.id.match(/\d+$/)?.[0] === String(n)))) n++
  return {
    id: prefix + n, name: label + '第' + n + kinds[kind] + '团', side, kind, at, ...(nation && { nation }),
    hp: 100, morale: 100, supply: 100, path: null, progress: 0, fighting: false,
  }
}

export function paint(s: Scenario, at: number, brush: Brush): Result {
  const current = s.cells[at]
  const occupied = s.units.some(u => u.at === at)
  const next = { ...current }
  switch (brush.type) {
    case 'unit':
      if (current.terrain === 'river') return { message: '河流上无法部署部队，请先架桥。' }
      if (occupied) return { message: '此格已有部队，请先移除或选择空格。' }
      if (s.units.length >= maxUnits) return { message: '双方合计最多部署 64 支部队。' }
      return { scenario: { ...s, units: [...s.units, deploy(s, at, brush.side, brush.kind, brush.redNation)] } }
    case 'removeUnit':
      if (!occupied) return { scenario: s }
      return { scenario: { ...s, units: s.units.filter(u => u.at !== at) } }
    case 'terrain': {
      const sea = brush.terrain === 'river' && !!brush.sea
      if (current.terrain === brush.terrain && !!current.sea === sea) return { scenario: s }
      if (current.hq && brush.terrain !== 'town') return { message: '请先在据点设置中取消战略中枢。' }
      if (brush.terrain === 'river' && (current.road || current.objective || occupied)) {
        return { message: '此格有道路、据点或部队，请先移除。' }
      }
      next.terrain = brush.terrain
      if (brush.terrain === 'town' && next.owner && !next.nation && hasNations(s)) {
        next.nation = nationFor(s, at, next.owner)
      }
      if (brush.terrain !== 'town') delete next.townLevel
      if (sea) next.sea = true
      else delete next.sea
      break
    }
    case 'road':
      if (brush.enabled === !!current.road) return { scenario: s }
      if (brush.enabled && current.terrain === 'river') return { message: '跨河铺路需要先架桥。' }
      if (brush.enabled) next.road = true
      else delete next.road
      break
    case 'objective':
      if (brush.owner === null) {
        if (!current.objective) return { scenario: s }
        delete next.objective
        delete next.townLevel
        delete next.owner
        delete next.nation
        delete next.vp
        delete next.hq
      } else {
        if (current.terrain === 'river') return { message: '河流上无法设置据点，请先架桥。' }
        const level = brush.townLevel === undefined ? current.townLevel : brush.townLevel ?? undefined
        if (level !== undefined && (current.terrain !== 'town' || !validLevel(level))) {
          return { message: '仅城镇据点可设置 1 至 3 级城镇等级。' }
        }
        if (level) next.townLevel = level
        else delete next.townLevel
        const vp = brush.vp ?? current.vp ?? 0
        const hq = brush.hq === undefined ? current.hq : brush.hq ? brush.owner : undefined
        if (!integer(vp, 0, maxPointValue)) return { message: '据点分值须为 1 至 20 的整数。' }
        if (!s.victoryTarget && (vp || hq)) return { message: '请先在胜利规则中启用胜利点模式。' }
        if ((hq || brush.hq) && (!brush.owner || hq !== brush.owner || current.terrain !== 'town')) {
          return { message: '战略中枢须为本方城镇据点，请在据点设置中同时调整归属。' }
        }
        const nation = brush.owner ? nationFor(s, at, brush.owner, brush.redNation) : undefined
        if (current.objective && (current.owner || '') === brush.owner && current.nation === nation && (current.vp || 0) === vp && current.hq === hq && current.townLevel === level) {
          return { scenario: s }
        }
        next.objective = true
        next.owner = brush.owner
        if (nation) next.nation = nation
        else delete next.nation
        if (vp) next.vp = vp
        else delete next.vp
        if (hq) next.hq = hq
        else delete next.hq
      }
      break
    case 'name':
      if (brush.name === (current.name || '')) return { scenario: s }
      if (brush.name) next.name = brush.name
      else delete next.name
      break
  }
  const cells = s.cells.slice()
  cells[at] = next
  return { scenario: { ...s, cells } }
}

export type History = { past: Scenario[]; present: Scenario; future: Scenario[] }
export function begin(initial: Scenario): History {
  // 官方剧本的初始士气可能不同，自制地图统一满状态开局。
  const units = initial.units.map(u => ({ ...u, hp: 100, morale: 100, supply: 100 }))
  return { past: [], present: { ...initial, units }, future: [] }
}

export function change(history: History, action: Scenario | 'undo' | 'redo'): History {
  const { past, present, future } = history
  if (action === 'undo') {
    if (!past.length) return history
    return { past: past.slice(0, -1), present: past[past.length - 1], future: [present, ...future] }
  }
  if (action === 'redo') {
    if (!future.length) return history
    return { past: [...past, present], present: future[0], future: future.slice(1) }
  }
  if (action === present) return history
  return { past: [...past.slice(-199), present], present: action, future: [] }
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function label(value: unknown, max: number): value is string {
  return typeof value === 'string' && !!value.trim() && [...value].length <= max && !/\p{Cc}/u.test(value)
}

function member<T extends string>(choices: Record<T, string>, value: unknown): value is T {
  return typeof value === 'string' && Object.hasOwn(choices, value)
}

function integer(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
}

export function victoryOverview({ cells, units }: Scenario) {
  const garrison = new Map(units.map(unit => [unit.at, unit.side]))
  const scores = { blue: 0, red: 0 }
  const headquarters = { blue: 0, red: 0 }
  const occupiedHeadquarters = { blue: 0, red: 0 }
  let total = 0
  cells.forEach((cell, at) => {
    if (!cell.objective) return
    const score = cell.vp || 1
    const owner = garrison.get(at) ?? cell.owner
    total += score
    if (owner) scores[owner] += score
    if (cell.hq) {
      headquarters[cell.hq]++
      if (owner && owner !== cell.hq) occupiedHeadquarters[cell.hq]++
    }
  })
  return { total, scores, headquarters, occupiedHeadquarters }
}

export function setVictoryTarget(s: Scenario, target: number): Result {
  if (!integer(target, 0, s.cells.length * maxPointValue)) return { message: '胜利目标须为有效整数。' }
  if (target === 0 && s.theater === 'east') return { message: '东线地图须使用胜利点模式。' }
  if (target === (s.victoryTarget ?? 0)) return { scenario: s }
  if (target > 0) return { scenario: { ...s, victoryTarget: target } }
  const next = { ...s, cells: s.cells.map(cell => {
    if (!cell.vp && !cell.hq) return cell
    const plain = { ...cell }
    delete plain.vp
    delete plain.hq
    return plain
  }) }
  delete next.victoryTarget
  return { scenario: next }
}

function victoryProblem(s: Scenario) {
  const target = s.victoryTarget ?? 0
  if (!target) return s.theater === 'east' ? '东线地图须使用胜利点模式。' : ''
  const { total, scores, headquarters, occupiedHeadquarters } = victoryOverview(s)
  if (target <= total / 2 || target > total) return `胜利目标须为 ${Math.floor(total / 2) + 1} 至 ${total} 分。`
  const factions = factionNames(s)
  for (const side of sides) {
    if (scores[side] >= target) return `${factions[side]}开局已达胜利目标，请调整部署、据点或目标。`
  }
  if (!!headquarters.blue !== !!headquarters.red) return '使用战略中枢时，双方须各有至少一座。'
  for (const side of sides) {
    if (headquarters[side] > 0 && occupiedHeadquarters[side] === headquarters[side]) {
      return `${factions[side]}的战略中枢开局已全被占领，请调整部署。`
    }
    if (occupiedHeadquarters[side] > 0) {
      const unit = s.units.find(u => u.side !== side && s.cells[u.at].hq === side)
      if (unit) return `${unit.at % s.width + 1} 列 ${Math.floor(unit.at / s.width) + 1} 行是${factions[side]}的战略中枢，请移走敌方部队。`
    }
  }
  return ''
}

export function readiness(s: Scenario) {
  const { cells, units, width, height } = s
  const blue = units.filter(u => u.side === 'blue').length
  const red = units.length - blue
  const objectives = cells.filter(c => c.objective).length
  const counts = { blue, red, objectives }
  const factions = factionNames(s)
  const missing = [!objectives && '据点', !blue && factions.blue + '部队', !red && factions.red + '部队'].filter(Boolean)
  if (missing.length) return { ...counts, problem: '还需' + missing.join('、') }

  // 只要求部队和据点之间能通行，允许存在没有部署的孤岛。
  const reachable = new Uint8Array(cells.length)
  const queue = [units[0].at]
  reachable[queue[0]] = 1
  for (let head = 0; head < queue.length; head++) {
    for (const next of neighbors(queue[head], width, height)) {
      if (next === -1 || reachable[next] || cells[next].terrain === 'river') continue
      reachable[next] = 1
      queue.push(next)
    }
  }
  // 先按部队顺序，再按据点格号。驻军和据点分别计数，同一格只定位一次。
  const isolatedUnits = units.filter(u => !reachable[u.at]).map(u => u.at)
  const isolatedObjectives: number[] = []
  cells.forEach((cell, at) => { if (cell.objective && !reachable[at]) isolatedObjectives.push(at) })
  const locations = [...new Set([...isolatedUnits, ...isolatedObjectives])]
  if (locations.length) {
    const isolated = locations[0]
    const pos = (isolated % width + 1) + ' 列 ' + (Math.floor(isolated / width) + 1) + ' 行'
    return {
      ...counts, problem: pos + '与首支部队不通，请架桥', isolatedAt: isolated,
      isolation: { locations, units: isolatedUnits.length, objectives: isolatedObjectives.length },
    }
  }
  return { ...counts, problem: victoryProblem(s) }
}

// 导入、导出和使用地图共用同一份规则。只保留场景字段，不附带对局状态。
export function checkMap(value: unknown): Result {
  const result = checkDraft(value)
  if ('message' in result) return result
  const { problem } = readiness(result.scenario)
  return problem ? { message: problem } : result
}

// 草稿仅放宽最后的玩法校验，仍逐项验证并只保留场景字段。
export function checkDraft(value: unknown): Result {
  if (!record(value)) return { message: '文件内容应为一张 JSON 地图。' }
  const { name, width, height, cells, units, victoryTarget, theater } = value
  if (!label(name, mapNameLimit)) return { message: '地图名称须为 1 至 ' + mapNameLimit + ' 个可见字符。' }
  if (!integer(width, extent.minWidth, extent.maxWidth) || !integer(height, extent.minHeight, extent.maxHeight)) {
    return { message: dimensionMessage }
  }
  if (!Array.isArray(cells) || cells.length !== width * height) return { message: '格子数量应为 ' + width * height + '。' }
  if (!Array.isArray(units) || units.length > maxUnits) return { message: '请提供部队列表，双方合计最多 64 支。' }
  if (theater !== undefined && theater !== '' && theater !== 'east') return { message: '战区标记只能为 east 或留空。' }
  if (victoryTarget !== undefined && !integer(victoryTarget, 0, cells.length * maxPointValue)) {
    return { message: '胜利目标须为有效整数。' }
  }
  const scenario: Scenario = { name: name.trim(), width, height, cells: [], units: [] }
  const marked = [...units, ...cells].some(item => record(item) && item.nation !== undefined && item.nation !== '')
  if (marked && theater !== 'east') return { message: '仅东线地图可指定国家。' }
  if (theater === 'east') scenario.theater = theater
  if (typeof victoryTarget === 'number' && victoryTarget > 0) scenario.victoryTarget = victoryTarget
  for (let i = 0; i < cells.length; i++) {
    const c: unknown = cells[i]
    const pos = '第 ' + (i % width + 1) + ' 列第 ' + (Math.floor(i / width) + 1) + ' 行'
    if (!record(c) || !member(terrains, c.terrain)) return { message: pos + '的地形无效。' }
    if (c.name !== undefined && c.name !== '' && !label(c.name, placeNameLimit)) return { message: pos + '的地名无效。' }
    if ((c.road !== undefined && typeof c.road !== 'boolean') || (c.objective !== undefined && typeof c.objective !== 'boolean')) {
      return { message: pos + '的道路和据点标记应为布尔值。' }
    }
    if (c.owner !== undefined && c.owner !== '' && (!member(forces, c.owner) || !c.objective)) {
      return { message: pos + '的据点归属无效。' }
    }
    if (c.terrain === 'river' && (c.road || c.objective)) return { message: pos + '的河流上不能铺路或设置据点。' }
    if (c.sea !== undefined && (typeof c.sea !== 'boolean' || (c.sea && c.terrain !== 'river'))) {
      return { message: pos + '的海面标记无效，海面须使用河流地形。' }
    }
    if (c.townLevel !== undefined) {
      if (!c.objective || c.terrain !== 'town' || !validLevel(c.townLevel)) {
        return { message: pos + '的城镇等级须为 1 至 3 的整数，且仅适用于城镇据点。' }
      }

    }
    if (c.vp !== undefined && (!integer(c.vp, 0, maxPointValue) || (c.vp > 0 && (!c.objective || !scenario.victoryTarget)))) {
      return { message: pos + '的分值无效，只有胜利点模式的据点可设置 1 至 20 分。' }
    }
    if (c.hq !== undefined && c.hq !== '' &&
        (!member(forces, c.hq) || !scenario.victoryTarget || c.terrain !== 'town' || !c.objective || c.owner !== c.hq)) {
      return { message: pos + '的战略中枢无效，中枢须为胜利点模式下的本方城镇据点。' }
    }
    const cell: Cell = { terrain: c.terrain }
    if (marked && ((c.nation !== undefined && c.nation !== '') || (c.owner && c.terrain === 'town'))) {
      if (!validNation(c.owner, c.nation)) return { message: pos + '的据点国别与归属不符或缺少国别。' }
      cell.nation = c.nation
    }
    if (c.name) cell.name = c.name.trim()
    if (c.road) cell.road = true
    if (c.objective) cell.objective = true
    if (c.owner) cell.owner = c.owner
    if (c.sea) cell.sea = true
    if (validLevel(c.townLevel)) cell.townLevel = c.townLevel
    if (c.vp) cell.vp = c.vp
    if (c.hq) cell.hq = c.hq
    scenario.cells.push(cell)
  }
  const ids = new Set<string>()
  const occupied = new Set<number>()
  for (let i = 0; i < units.length; i++) {
    const unit: unknown = units[i]
    const pos = '第 ' + (i + 1) + ' 支部队'
    if (!record(unit)) return { message: pos + '的格式无效。' }
    const { id, name, kind, side, at, hp, morale, supply, path, progress, fighting } = unit
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,48}$/.test(id) || ids.has(id)) return { message: pos + '的编号无效或重复。' }
    if (!label(name, 24)) return { message: pos + '的名称无效。' }
    if (!member(forces, side) || !member(kinds, kind)) return { message: pos + '的阵营或兵种无效。' }
    if (!integer(at, 0, cells.length - 1) || occupied.has(at) || scenario.cells[at].terrain === 'river') {
      return { message: pos + '的位置越界、与其他部队重叠或位于河流上。' }
    }
    if (hp !== 100 || morale !== 100 || supply !== 100) return { message: pos + '的兵力、士气和补给必须均为 100。' }
    if (!(path === null || (Array.isArray(path) && !path.length)) || progress !== 0 || fighting !== false) {
      return { message: pos + '须处于静止、未交战状态。' }
    }
    ids.add(id)
    occupied.add(at)
    if (marked && !validNation(side, unit.nation)) return { message: pos + '的国别与阵营不符或缺少国别。' }
    scenario.units.push({ id, name, kind, side, at, hp, morale, supply, path, progress, fighting,
      ...(marked && typeof unit.nation === 'string' && { nation: unit.nation }) })
  }
  return { scenario }
}
