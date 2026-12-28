import type { Cell, Kind, Scenario, Side, Terrain, Unit } from './types'

type Point = readonly [column: number, row: number]
type Place = readonly [at: Point, name: string, owner?: Side | '']
type Deployment = readonly [at: Point, kind: Kind, name: string]

const width = 17
// 马恩河支流从东北斜向西南。北岸密林连着山脊，南岸村镇之间留出田野和公路。
const rows = [
  'ffhhh....ff......',
  'ff.hhh.....v..ff.',
  '.ff..hh.......h~~',
  'fff...h....~~~~~.',
  '.ffft...t~~~.ff..',
  '..f...~~=.f..ff..',
  'f..f~~~..f...hh..',
  'f~~=......f..hvh.',
  '~~f...t.f...fff..',
  'ff....fv...ff..h.',
  'fff..fff....hhh..',
]

const terrainKeys: Record<string, Terrain> = {
  '.': 'plain', f: 'forest', h: 'hill', '~': 'river', '=': 'bridge', v: 'town', t: 'trench',
}

// 坐标从左上角第 1 列第 1 行起算。道路逐格标注，先看两岸横线，再看过河纵线。
const roads: readonly (readonly Point[])[] = [
  [[4, 8], [4, 7], [4, 6], [5, 5], [5, 4], [6, 4], [7, 4], [8, 4], [9, 4]],
  [[4, 8], [5, 9], [6, 9], [7, 9], [8, 9], [9, 9]],
  [[12, 2], [12, 3], [11, 3], [10, 3], [9, 4], [9, 5], [9, 6], [9, 7], [9, 8], [9, 9], [8, 10]],
  [[9, 8], [10, 8], [11, 7], [12, 7], [13, 7], [14, 7], [15, 7], [15, 8]],
  [[9, 6], [10, 6], [11, 7]],
  [[12, 2], [13, 2], [14, 3], [15, 3]],
]

const places: readonly Place[] = [
  [[8, 10], '南榆村', 'blue'], [[15, 8], '石坡庄', 'blue'], [[12, 2], '白榛镇', 'red'],
  [[9, 6], '榆石桥', 'red'], [[4, 8], '磨坊桥', ''],
  [[9, 5], '北桥头战壕'], [[11, 7], '河湾岔路'], [[7, 4], '北岸林道'],
]

const blue: readonly Deployment[] = [
  // 中路步骑从西南和东面邻格压向桥面，野炮在西南后方借友军视野直射。
  [[9, 7], 'infantry', '法军榆桥步兵连'],
  [[10, 6], 'cavalry', '法军河湾骑兵队'],
  [[9, 8], 'artillery', '法军榆桥野炮连'],
  [[5, 9], 'infantry', '法军磨坊前卫连'],
  [[6, 9], 'cavalry', '法军磨坊侦骑队'],
  [[7, 10], 'artillery', '法军南榆野炮连'],
  [[14, 7], 'infantry', '法军石坡前卫连'],
  [[15, 8], 'infantry', '法军石坡守备连'],
  [[12, 7], 'infantry', '法军河湾预备连'],
]

const red: readonly Deployment[] = [
  // 北桥头战壕留空，桥面前卫可退入战壕，北岸野炮也能火力反制。
  [[9, 6], 'infantry', '德军榆桥前卫连'],
  [[8, 5], 'infantry', '德军北桥头预备连'],
  [[9, 4], 'artillery', '德军榆桥野炮连'],
  [[4, 6], 'infantry', '德军磨坊步兵连'],
  [[5, 5], 'cavalry', '德军磨坊骑兵队'],
  [[6, 4], 'artillery', '德军林道野炮连'],
  [[13, 3], 'infantry', '德军白榛预备连'],
  [[14, 3], 'cavalry', '德军北坡侦骑队'],
  [[11, 3], 'infantry', '德军白榛步兵连'],
]

function at([column, row]: Point) {
  return (row - 1) * width + column - 1
}

function deploy(side: Side, deployments: readonly Deployment[]): Unit[] {
  return deployments.map(([point, kind, name], index) => ({
    id: (side === 'blue' ? 'b' : 'r') + (index + 1),
    name, side, kind, at: at(point),
    hp: 100, morale: 100, supply: 100, path: null, progress: 0, fighting: false,
  }))
}

function makeBridgehead(): Scenario {
  const cells = rows.flatMap((row, index): Cell[] => {
    if (row.length !== width) throw new Error(`Invalid bridgehead map width at row ${index + 1}`)
    return [...row].map(symbol => {
      const terrain = terrainKeys[symbol]
      if (!terrain) throw new Error(`Invalid bridgehead terrain: ${symbol}`)
      return { terrain }
    })
  })
  for (const route of roads) {
    for (const point of route) {
      const cell = cells[at(point)]
      if (cell.terrain === 'river') throw new Error(`Bridge required at ${point.join(', ')}`)
      cell.road = true
    }
  }
  for (const [point, name, owner] of places) {
    const cell = cells[at(point)]
    cell.name = name
    if (owner !== undefined) {
      cell.objective = true
      cell.owner = owner
    }
  }
  return {
    name: '桥头反击战', width, height: rows.length, cells,
    units: [...deploy('blue', blue), ...deploy('red', red)],
  }
}

export const bridgehead: Scenario = makeBridgehead()
