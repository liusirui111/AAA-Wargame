import type { Cell, Scenario, Settlement, Side, State } from './types.ts'

type SettlementContext = Pick<Scenario, 'victoryTarget'> & { settlement?: Settlement }

// 原始分数线标记权重模式，房间覆盖只影响结算。显式零表示关闭。
export function resolveSettlement({ victoryTarget = 0, settlement }: SettlementContext) {
  return {
    scoreTarget: settlement?.scoreTarget ?? victoryTarget,
    timeLimit: settlement?.timeLimit ?? 0,
    holdMinutes: settlement?.holdMinutes ?? (victoryTarget > 0 ? 0 : 120),
  }
}

export const easternForces = { blue: '俄军', red: '德奥联军' }
export const alliedForces = { blue: '协约国', red: '同盟国' }
export const factionFor = (map?: Pick<Scenario, 'theater'> | null) =>
  map?.theater === 'east' ? easternForces : alliedForces

export function sectorFor(map: Scenario, at: number) {
  return map.theater === 'east'
    ? Math.floor((Math.floor(at / map.width) * 3) / map.height)
    : Math.floor(((at % map.width) * 3) / map.width)
}

export const sectorsFor = (map: Scenario) =>
  map.theater === 'east' ? ['北线', '中线', '南线'] : ['西翼', '中央', '东翼']
export const opposing = (side: Side): Side => side === 'blue' ? 'red' : 'blue'
export const pointsFor = (c: Cell) => c.objective ? c.vp || 1 : 0

export type City = Cell & { at: number; points: number }

// 每次从公开格子计算当前控制值。中枢归属不随易手改变，控制者单独记录。
export function situation(map: Pick<Scenario, 'cells'>) {
  const cities: City[] = []
  const bases: Record<Side, City[]> = { blue: [], red: [] }
  const score = { blue: 0, red: 0 }
  const falls = { blue: 0, red: 0 }
  let total = 0
  map.cells.forEach((c, at) => {
    if (!c.objective) return
    const points = pointsFor(c)
    const city = { ...c, at, points }
    total += points
    if (c.owner) score[c.owner] += points
    if (c.hq) {
      bases[c.hq].push(city)
      if (c.owner === opposing(c.hq)) falls[c.hq]++
    }
    cities.push(city)
  })
  return { cities, bases, score, falls, total }
}
export type Situation = ReturnType<typeof situation>

// 推演一次易手只用于选点，最终胜负由服务器在同一战场分钟内统一判定。
export function afterCapture(board: Situation, city: City, side: Side, target: number) {
  const other = opposing(side)
  const gain = city.owner === side ? 0 : city.points
  const ours = board.score[side] + gain
  const theirs = board.score[other] - (city.owner === other ? city.points : 0)
  const overrun = !!gain && city.hq === other && board.falls[other] + 1 === board.bases[other].length
  return { gain, ours, theirs, overrun, need: Math.max(0, target - ours) }
}

export function controlWinner(blue: number, red: number): Side | 'draw' {
  if (blue === red) return 'draw'
  return blue > red ? 'blue' : 'red'
}

export function forecastCapture(
  map: SettlementContext & Pick<State, 'holdSide' | 'holdMinutes'>,
  board: Situation,
  city: City,
  side: Side,
) {
  const rules = resolveSettlement(map)
  const enemy = opposing(side)
  const projected = afterCapture(board, city, side, rules.scoreTarget)
  const falls = { ...board.falls }
  if (city.hq && projected.gain) {
    if (city.hq !== side) falls[enemy]++
    else if (city.owner === enemy) falls[side]--
  }
  const remaining = board.bases[enemy].length - falls[enemy]
  const theirRemaining = board.bases[side].length - falls[side]
  const ourHQ = board.bases[enemy].length > 0 && remaining === 0
  const theirHQ = board.bases[side].length > 0 && theirRemaining === 0
  const ourTarget = rules.scoreTarget > 0 && projected.ours >= rules.scoreTarget
  const theirTarget = rules.scoreTarget > 0 && projected.theirs >= rules.scoreTarget
  const ours = ourHQ || ourTarget
  const theirs = theirHQ || theirTarget
  const immediate = ours && theirs ? 'draw' : ours ? side : theirs ? enemy : ''
  const deadline = side === 'blue'
    ? controlWinner(projected.ours, projected.theirs)
    : controlWinner(projected.theirs, projected.ours)
  // 丢掉过半控制会清零。刚取得多数时从零开始累计。
  const threshold = Math.floor(board.cities.length / 2) + 1
  const leader: Side | '' = !rules.holdMinutes ? '' :
    projected.ours >= threshold ? side : projected.theirs >= threshold ? enemy : ''
  const held = leader && map.holdSide === leader ? map.holdMinutes : 0
  return {
    ...projected, remaining, theirRemaining, ourHQ, theirHQ, ourTarget, theirTarget, immediate, deadline,
    hold: { leader, held, threshold, remaining: Math.max(0, rules.holdMinutes - held) },
  }
}

export function goalSummary(map: Pick<Scenario, 'cells'> & SettlementContext) {
  const { scoreTarget, timeLimit, holdMinutes } = resolveSettlement(map)
  const goals: string[] = []
  if (scoreTarget) goals.push('控制 ' + scoreTarget + ' 分胜利点')
  if (holdMinutes) goals.push('连续控制过半据点 ' + holdMinutes + ' 分钟（按据点数量，失去过半即清零，暂停不计时）')
  if (map.cells.some(c => c.hq)) goals.push('占领敌方全部战略中枢')
  const victory = goals.length ? goals.join('、') + '，或全歼敌军。' : '全歼敌军可获胜。'
  return victory + (timeLimit ? '整局限时 ' + timeLimit + ' 个战场分钟，从开局计时，暂停不计时。到时若仍未分胜负，控制分高者胜，同分平局。' : '')
}

export function cityName(c: Cell, at: number) {
  return c.name || '据点 ' + (at + 1)
}
