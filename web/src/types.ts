export type Side = 'red' | 'blue'
export type Terrain = 'plain' | 'forest' | 'hill' | 'river' | 'bridge' | 'town' | 'trench'
export type Kind = 'infantry' | 'cavalry' | 'artillery'
export interface Cell {
  nation?: string
  townLevel?: 1 | 2 | 3
  vp?: number
  hq?: Side
  sea?: boolean
  terrain: Terrain
  name?: string
  road?: boolean
  objective?: boolean
  owner?: Side | ''
}
export interface Unit {
  nation?: string
  routed?: boolean
  routTo?: number
  waypoints?: number[]
  disruption?: number
  regroupUntil?: number
  xp?: number
  general?: number
  autoBarrage?: boolean
  autoAim?: boolean
  stance?: 'dig' | 'scout' | 'barrage' | 'withdraw'
  until?: number
  aim?: number
  readyAt?: number
  cutOff?: boolean
  id: string
  name: string
  side: Side
  kind: Kind
  at: number
  hp: number
  morale: number
  supply: number
  path: number[] | null
  progress: number
  fighting: boolean
}
export interface Scenario {
  theater?: 'east'
  victoryTarget?: number
  name: string
  width: number
  height: number
  cells: Cell[]
  units: Unit[]
}
export type ArmyMode = 'idle' | 'defend' | 'attack'
export type LineMode = 'defend' | 'attack'
export type Doctrine = 'balanced' | 'assault' | 'careful'
export type ArmyStage = { mode: LineMode; line: number[] }
export type BattleInfo = {
  unitId: string
  at: number
  width: number
  supporting?: boolean
  flank?: boolean
  combined?: boolean
  power: number
}
export interface Army {
  sector?: number
  fireAt?: number
  progress?: {
    reason: 'objective' | 'contact' | 'anchor' | 'assembly' | 'unavailable' | 'paused' | 'ready'
    ready: number
    need: number
    at?: number
  }
  queue?: ArmyStage[]
  doctrine?: Exclude<Doctrine, 'balanced'>
  id: number
  side: Side
  members: string[]
  general: number
  front?: number[]
  offensive?: number[]
  mode: ArmyMode
  paused: boolean
  targets?: Record<string, number>
  manual?: string[]
}
export type ArmyOrder = {
  expectedGuns?: { id: string; autoBarrage: boolean }[]
  expectedRoster?: { army: number; units?: number[] } | { units: number[]; army?: never }
  expectedManualRevision?: number
  expectedFocusRevision?: number
  expectedArmy?: { manualRevision?: number; fireAt?: number; focusRevision?: number; mode: ArmyMode; line: number[]; queue: ArmyStage[]; members: string[]; manual: string[]; paused: boolean }
  expectedPlan?: ArmyStage & { queue: ArmyStage[] }
  type: 'army'
  armyId: number
  action:
    | `sector-${0 | 1 | 2 | 3}`
    | 'sector-pause'
    | 'sector-resume'
    | 'organize'
    | 'fire-on'
    | 'fire-off'
    | 'focus-fire'
    | 'clear-focus'
    | 'form'
    | 'join-free'
    | 'assign'
    | 'remove'
    | 'disband'
    | 'appoint'
    | 'defend'
    | 'attack'
    | 'queue-attack'
    | 'queue-defend'
    | 'undo-stage'
    | 'next-stage'
    | 'doctrine-balanced'
    | 'doctrine-assault'
    | 'doctrine-careful'
    | 'pause'
    | 'resume'
    | 'return-unit'
    | 'preview-march'
    | 'commit-march'
    | 'preview-waypoints'
    | 'commit-waypoints'
    | 'edit-front'
    | 'clear'
  target?: number
  previewId?: number
  expectedArmyIds?: number[]
  expectedSectors?: [string[], string[], string[]]
  unitIds?: string[]
  baseLine?: number[]
  line?: number[]
  general?: number
}
export interface FieldOrders {
  focusToken?: object
  staleFocus?: () => void
  lineToken?: object
  appendToken?: object
  staleLine?: () => void
  proposal?: { target: number; line: number[]; mode: LineMode; armyId: number; append?: boolean }
  appending?: boolean
  quickStage?: LineMode
  selected: string[]
  activeId: number | null
  drawing: LineMode | null
  box: boolean
  onSelect: (ids: string[], additive: boolean) => void
  onDraw: (line: number[], append?: boolean) => void
  cancel: () => void
}
// 仅记录创建时覆盖的条件。省略沿用剧本，显式零表示关闭。
export type Settlement = { scoreTarget?: number; timeLimit?: number; holdMinutes?: number }
type KindLoss = { hp: number; units: number }
export interface State extends Scenario {
  commandNation?: string
  nationLosses?: Record<string, { hp: number; units: number }>
  // 本方在线协作记录仅供实战战报列表使用。
  commandReports?: { minute: number; text: string; at: number }[]
  settlement?: Settlement
  funds?: Partial<Record<Side, number>>
  casualties?: Partial<Record<Side, { hp: number; units: number }>>
  casualtiesSince?: number
  // 溃退掉队已计入总战损，缺少记录时不推算历史损失。
  attritionLosses?: Partial<Record<Side, { hp: number; units: number }>>
  attritionLossesSince?: number
  sectorLosses?: Partial<Record<Side, { hp: number; units: number }[]>>
  sectorLossesSince?: number
  // 各阵营依次记录步兵、骑兵、炮兵。未公开或未记录的阵营不补零。
  kindLosses?: Partial<Record<Side, [KindLoss, KindLoss, KindLoss]>>
  kindLossesSince?: number
  surrendered?: Side
  battles?: BattleInfo[]
  armies?: Army[]
  musters?: { side: Side; at: number; until: number; readyAt: number; kind?: Kind; rallyAt?: number }[]
  visible?: boolean[]
  contacts?: { at: number; kind: Kind; minute: number }[]
  holdSide: Side | ''
  holdMinutes: number
  minute: number
  winner: Side | 'draw' | ''
  events: {
    minute: number
    text: string
    at?: number
    from?: number
    unitId?: string
    calc?: string
    impact?: { before: number; after: number; organization: number; remaining: number; friendly?: boolean }
    category?: 'combat' | 'recruit' | 'objective' | 'march-stop'
  }[] | null
}
export interface MapProps {
  deployment?: { line: readonly number[]; skipped: readonly { at: number }[] }
  terrainOnly?: boolean
  miniatures?: boolean
  overlay?: 'normal' | 'supply' | 'frontage'
  field?: FieldOrders
  aimMode?: 'move' | 'barrage' | 'withdraw' | null
  plannedAt?: number | null
  marchPath?: number[]
  scenario: Scenario
  selectedId: string | null
  side: Side
  grid: boolean
  editing: boolean
  focus: {
    action: 'in' | 'out' | 'reset' | 'center' | 'locate'
    at?: number
    overview?: number[]
    closeUp?: boolean
    seq: number
  } | null
  onCell: (index: number, rightClick: boolean, append?: boolean, concentrate?: boolean) => void
  onHover: (index: number | null) => void
  onZoom?: (scale: number) => void
  onViewport?: (bounds: { x: number; y: number; width: number; height: number }) => void
}
export interface Player {
  nation?: string
  id: string
  name: string
  side: Side
  online: boolean
}
export interface Room {
  rosterRevisions?: { armyIdentities?: Record<number, number>; armies: Record<number, number>; units: Record<string, number> }
  manualRevisions?: Record<number, number>
  focusRevisions?: Record<number, number>
  surrenderVotes?: string[]
  rules?: number
  type: 'state'
  code: string
  hostId: string
  solo: boolean
  speed: number
  players: Player[]
  state: State
}
