import type { Cell, Kind, Scenario, Side, Terrain, Unit } from './types'

type Point = readonly [column: number, row: number]
type Place = readonly [at: Point, name: string, owner?: Side | '']
type Deployment = readonly [at: Point, kind: Kind, name: string]

const terrainKeys = new Map<string, Terrain>([
  ['.', 'plain'], ['f', 'forest'], ['h', 'hill'], ['~', 'river'],
  ['=', 'bridge'], ['v', 'town'], ['t', 'trench'],
])

function scenario(
  name: string,
  width: number,
  rows: readonly string[],
  roads: readonly (readonly Point[])[],
  places: readonly Place[],
  blue: readonly Deployment[],
  red: readonly Deployment[],
): Scenario {
  const height = rows.length
  const cells: Cell[] = rows.flatMap((row, index) => {
    const symbols = [...row.replaceAll(' ', '')]
    if (symbols.length !== width) throw new Error(`Invalid width in ${name}, row ${index + 1}`)
    return symbols.map(symbol => {
      const terrain = terrainKeys.get(symbol)
      if (!terrain) throw new Error(`Invalid terrain symbol: ${symbol}`)
      return { terrain }
    })
  })

  // 坐标与地图编辑器一致，从左上角第 1 列第 1 行起算。
  function at([column, row]: Point) {
    if (column < 1 || column > width || row < 1 || row > height) {
      throw new Error(`Out-of-bounds coordinate in ${name}: ${column}, ${row}`)
    }
    return (row - 1) * width + column - 1
  }

  function markRoad(point: Point) {
    const cell = cells[at(point)]
    if (cell.terrain === 'river') throw new Error(`Road requires a bridge in ${name}: ${point.join(', ')}`)
    cell.road = true
  }

  for (const route of roads) {
    markRoad(route[0])
    for (let i = 1; i < route.length; i++) {
      const [column, row] = route[i - 1]
      const [nextColumn, nextRow] = route[i]
      const dx = nextColumn - column
      const dy = nextRow - row
      const steps = Math.max(Math.abs(dx), Math.abs(dy))
      // 横竖直段可省略中间格，斜段逐格标注，遵守奇数索引行右移。
      if (dx && dy && (Math.abs(dy) !== 1 || dx !== (row % 2 === 0 ? 1 : -1))) {
        throw new Error(`Nonadjacent diagonal road in ${name}: ${column}, ${row}`)
      }
      for (let step = 1; step <= steps; step++) {
        markRoad([column + Math.sign(dx) * step, row + Math.sign(dy) * step])
      }
    }
  }

  for (const [point, placeName, owner] of places) {
    const cell = cells[at(point)]
    cell.name = placeName
    if (owner !== undefined) {
      cell.objective = true
      cell.owner = owner
    }
  }

  function units(side: Side, deployments: readonly Deployment[]): Unit[] {
    return deployments.map(([point, kind, unitName], index) => ({
      id: (side === 'blue' ? 'b' : 'r') + (index + 1),
      name: unitName,
      side,
      kind,
      at: at(point),
      hp: 100,
      morale: 100,
      supply: 100,
      path: null,
      progress: 0,
      fighting: false,
    }))
  }

  return { name, width, height, cells, units: [...units('blue', blue), ...units('red', red)] }
}

const pineRidge = scenario(
  '松脊隘口',
  13,
  [
    'ff..hh..ff...',
    'f..hh..hff...',
    'fff.hh..v.ht.',
    '.ff.h.hhh..f.',
    '..ff..hhh.f..',
    '.fhfh..f..ff.',
    '..v.t..ff..f.',
    'f...ff.hhh...',
    'ff......h..ff',
  ],
  [
    [[3, 7], [4, 7], [4, 6], [5, 6], [6, 5], [6, 4], [7, 3], [9, 3]],
    [[4, 7], [7, 7], [7, 6], [9, 6], [10, 5], [10, 3], [9, 3]],
  ],
  [
    [[3, 7], '石栎村', 'blue'],
    [[6, 5], '松脊隘口', ''],
    [[9, 3], '榆岗镇', 'red'],
    [[8, 4], '榆岗高地'],
    [[10, 5], '东坡岔路'],
  ],
  [
    [[4, 7], 'infantry', '法军隘口步兵连'],
    [[5, 7], 'infantry', '法军石栎预备连'],
    [[4, 6], 'cavalry', '法军林缘骑兵队'],
    [[3, 7], 'artillery', '法军石栎野炮连'],
  ],
  [
    [[8, 4], 'infantry', '德军榆岗前卫连'],
    [[9, 3], 'infantry', '德军榆岗守备连'],
    [[7, 3], 'cavalry', '德军北坡骑兵队'],
    [[9, 2], 'artillery', '德军榆岗野炮连'],
  ],
)

const railJunction = scenario(
  '灰河铁路会战',
  27,
  [
    'fff..hh.. .hh..ff.. hhh...fff',
    '.ff.hhh.. ..h..ff.. .hhh..ff.',
    'ff..hh... .ff.t.... hhhh...f.',
    'f..h..fff ..ft..... .hh..t...',
    '...v..f.. ..f.v.... .h...v...',
    '..th...h. .ff....t. fff.f....',
    '.tt.fffh. .f..t..ff ff..v.f..',
    'f..f..~~~ ~.f.hh... .f.f...f.',
    '~~~~=~~.. .~~~=~~~~ ..~~=~~~~',
    '..f..f..f .t.f....~ ~~.t..ff.',
    '..f.v..ff .f....... f..f...ff',
    'f....f..h .fh..t..f ff..f.ff.',
    '..v...f.. ..f.v..f. f.h.v.f..',
    '.t..f..hh .h...ff.. fh..f...f',
    'f...f.hhh hh...f..h h..ff..ff',
    'ff..h..h. .hh.f..hh h..fff..f',
    'fff....hh ..h...hhh ...ff...f',
  ],
  [
    // 北岸与南岸公路横贯三翼，铁路走廊从北站经铁桥直抵南站。
    [[4, 5], [24, 5]],
    [[3, 13], [24, 13]],
    [[14, 3], [14, 15]],
    [[5, 5], [5, 13]],
    [[23, 4], [23, 13]],
    [[3, 13], [3, 15]],
    [[24, 5], [24, 3]],
  ],
  [
    [[3, 13], '榛溪村', 'blue'],
    [[14, 13], '灰河南站', 'blue'],
    [[14, 5], '灰河北站', 'red'],
    [[24, 5], '白榆镇', 'red'],
    [[5, 9], '旧磨坊桥', ''],
    [[14, 9], '灰河铁桥', ''],
    [[23, 9], '柳堤桥', ''],
    [[5, 11], '磨坊村'],
    [[23, 7], '北柳村'],
    [[23, 13], '南柳村'],
    [[4, 5], '北岸驿站'],
  ],
  [
    [[5, 12], 'infantry', '法军西岸步兵营'],
    [[5, 11], 'cavalry', '法军磨坊骑兵队'],
    [[3, 13], 'infantry', '法军榛溪守备营'],
    [[9, 12], 'artillery', '法军西翼野炮营'],
    [[14, 11], 'infantry', '法军南岸前卫营'],
    [[14, 13], 'infantry', '法军南站预备营'],
    [[17, 14], 'artillery', '法军南站野炮营'],
    [[23, 11], 'cavalry', '英军柳堤骑兵队'],
    [[21, 12], 'infantry', '英军柳堤步兵营'],
  ],
  [
    [[5, 7], 'cavalry', '德军磨坊侦骑队'],
    [[6, 6], 'infantry', '德军西翼步兵营'],
    [[12, 6], 'artillery', '德军北站野炮营'],
    [[14, 7], 'infantry', '德军铁桥前卫营'],
    [[14, 5], 'infantry', '德军北站守备营'],
    [[19, 6], 'artillery', '德军东翼野炮营'],
    [[23, 7], 'infantry', '德军北柳步兵营'],
    [[23, 6], 'cavalry', '德军柳堤骑兵队'],
    [[24, 5], 'infantry', '德军白榆预备营'],
  ],
)

export const campaigns: Scenario[] = [pineRidge, railJunction]
