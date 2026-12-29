import type { Cell, Kind, Scenario, Side, Unit } from './types'

type Point = readonly [column: number, row: number]
type Route = readonly Point[]
type Region = readonly [center: Point, width: number, height: number, angle: number]
type Post = readonly [at: Point, name: string, owner?: Side | '', townLevel?: 1 | 2 | 3]
type Detachment = readonly [at: Point, kind: Kind, name: string]

const width = 84
const height = 54
const index = ([column, row]: Point) => (row - 1) * width + column - 1

// 所有坐标均与地图编辑器一致，从左上角第 1 列第 1 行起算。
const rivers: readonly Route[] = [
  // 马恩河由东向西，乌尔克河从北侧汇入，两条莫兰河从南侧汇入。
  [[1, 33], [7, 32], [12, 33], [16, 31], [20, 28], [24, 29], [29, 31], [35, 30], [40, 28], [45, 28], [50, 25], [56, 25], [61, 23], [65, 24], [71, 25], [77, 23], [84, 23]],
  [[30, 1], [29, 6], [26, 11], [26, 16], [23, 19], [23, 23], [20, 28]],
  [[76, 46], [68, 44], [62, 41], [55, 40], [49, 37], [46, 35], [42, 33], [40, 28]],
  [[60, 54], [56, 50], [49, 49], [44, 45], [38, 46], [34, 42], [29, 43], [25, 40], [19, 39], [15, 35], [12, 33]],
]

const roads: readonly Route[] = [
  // 两条后方干线串起补给城镇。北岸前线道路连接四条渡河纵线。
  [[1, 14], [11, 12], [25, 12], [33, 14], [41, 17], [52, 15], [60, 16], [67, 13], [78, 14], [84, 15]],
  [[1, 41], [5, 37], [13, 36], [21, 42], [30, 45], [39, 44], [48, 45], [54, 43], [61, 43], [67, 40], [73, 43], [78, 47], [84, 48]],
  [[17, 20], [23, 23], [28, 23], [33, 24], [40, 24], [49, 22], [56, 21], [64, 20], [71, 20], [78, 21], [78, 14]],
  [[13, 36], [16, 39], [19, 39], [23, 37], [32, 35], [37, 36], [46, 38], [54, 33], [60, 35], [67, 40], [72, 35], [78, 35], [78, 47]],
  [[11, 12], [15, 16], [17, 20], [15, 24], [16, 31], [17, 33], [18, 35], [23, 37]],
  [[28, 23], [29, 31], [32, 35]],
  [[41, 17], [40, 24], [40, 28], [37, 33], [37, 36], [39, 44]],
  [[52, 15], [56, 21], [56, 25], [54, 30], [54, 33]],
  [[67, 13], [71, 20], [71, 25], [72, 31], [72, 35]],
  [[61, 43], [61, 49], [68, 51], [78, 47]],
]

// 按相邻山脊和成片林地布置地貌。宽高为半轴，角度以平原格的横轴为基准。
const hills: readonly Region[] = [
  [[11, 8], 12, 4, -0.25], [[18, 17], 6, 3, 0.55], [[12, 27], 7, 2.8, -0.28],
  [[31, 8], 7, 3.5, 0.72], [[33, 21], 7, 2.5, 0.1], [[48, 20], 7.5, 3.5, -0.33],
  [[58, 18], 7.5, 3, 0.2], [[69, 17], 7, 2.4, -0.2], [[79, 8], 9.5, 4, 0.45],
  [[28, 35], 7, 2.1, -0.18], [[35, 38], 5.5, 2.5, 0.3], [[51, 33], 6, 2.5, -0.38],
  [[63, 32], 8, 2.7, 0.57], [[76, 30], 8, 3.3, -0.28], [[77, 38], 9, 3.4, 0.23],
  [[65, 47], 11, 3.4, 0.38], [[44, 51], 10, 3.2, -0.25], [[13, 47], 12, 3.8, -0.42],
]
const forests: readonly Region[] = [
  [[5, 5], 6.5, 3.2, 0.5], [[16, 8], 5, 2.5, -0.5], [[20, 19], 3.5, 1.7, 0.45],
  [[7, 22], 7.2, 4.2, -0.38], [[31, 13], 5, 2.4, 0.55],
  [[39, 11], 8, 4.2, 0.33], [[46, 10], 7, 3.4, -0.42], [[43, 6], 5, 3, 0.6],
  [[33, 26], 5.5, 1.5, 0.12], [[47, 23], 4.6, 2, -0.48],
  [[55, 10], 4, 2, 0.7], [[64, 7], 7, 3.8, 0.23], [[70, 9], 5.7, 2.1, -0.57],
  [[79, 18], 7, 2.5, 0.23], [[62, 21], 4, 1.4, -0.35],
  [[22, 34], 5, 2, -0.24], [[29, 38], 5.3, 2.1, 0.2], [[34, 33], 3.2, 1.6, 0.25],
  [[46, 31], 4.3, 1.8, -0.3], [[53, 36], 5.4, 2.2, 0.4], [[59, 29], 5.5, 1.5, -0.5],
  [[65, 32], 5, 2.2, -0.15], [[76, 33], 5.6, 2.2, 0.33], [[82, 36], 4, 2.7, -0.3],
  [[8, 44], 6, 3.2, 0.1], [[19, 49], 7, 2.1, -0.32], [[29, 51], 6, 2, 0.2],
  [[46, 48], 6, 2.3, 0.43], [[56, 45], 3.6, 1.8, 0.1], [[73, 50], 6, 2.4, 0.3],
]

const posts: readonly Post[] = [
  [[5, 37], '拉尼', 'blue', 2], [[13, 36], '克雷西', 'blue', 1], [[30, 45], '库洛米耶', 'blue', 3],
  [[37, 36], '雷巴伊', 'blue', 1], [[61, 43], '拉费泰戈谢', 'blue', 2], [[78, 47], '塞扎讷', 'blue', 3],
  [[11, 12], '南特伊', 'red', 2], [[25, 12], '贝茨', 'red', 1], [[41, 17], '维莱科特雷', 'red', 3],
  [[52, 15], '乌尔希', 'red', 1], [[67, 13], '费尔昂塔德努瓦', 'red', 3], [[78, 14], '沙蒂永', 'red', 2],
  [[17, 20], '埃特雷皮伊', '', 1], [[40, 28], '拉费泰桥', ''], [[56, 25], '蒂耶里堡桥', ''],
  [[71, 25], '多尔芒桥', ''], [[67, 40], '蒙米拉伊', '', 2],
  [[32, 35], '于西南村', '', 1], [[72, 35], '欧尔拜', '', 1],
  [[16, 31], '莫城石桥'], [[29, 31], '于西渡口'], [[23, 23], '乌尔克桥'],
  [[40, 24], '萨西路口'], [[54, 33], '布瓦村'],
  [[7, 32], '马恩河下游'], [[29, 6], '乌尔克河'], [[68, 44], '小莫兰河'], [[49, 49], '大莫兰河'],
]

const blue: readonly Detachment[] = [
  // 乌尔克方向，法军由莫城以北向前展开。
  [[16, 21], 'infantry', '法军乌尔克前卫团'], [[15, 22], 'cavalry', '法军乌尔克骑兵队'],
  [[14, 25], 'infantry', '法军莫城步兵团'], [[12, 24], 'artillery', '法军莫城野炮营'],
  [[16, 30], 'infantry', '法军石桥守备团'], [[13, 36], 'infantry', '法军克雷西预备团'],
  // 远征军先头已抵拉费泰南岸，两支步兵与骑兵互相照应。
  [[40, 29], 'infantry', '英军拉费泰前卫团'], [[39, 30], 'infantry', '英军南桥头步兵团'],
  [[40, 30], 'cavalry', '英军拉费泰侦骑队'], [[39, 32], 'artillery', '英军河谷野炮营'],
  [[37, 33], 'infantry', '英军河岸步兵团'], [[37, 36], 'infantry', '英军雷巴伊预备团'],
  [[35, 32], 'artillery', '英军西岸炮兵营'],
  // 蒂耶里堡方向沿南岸支援路集中。
  [[56, 26], 'infantry', '法军蒂耶里堡前卫团'], [[55, 27], 'cavalry', '法军河湾骑兵队'],
  [[54, 29], 'infantry', '法军河湾步兵团'], [[57, 30], 'artillery', '法军河湾炮兵营'],
  [[54, 33], 'infantry', '法军布瓦预备团'], [[59, 38], 'infantry', '法军小莫兰步兵团'],
  // 东翼在多尔芒和蒙米拉伊分别部署。
  [[71, 26], 'infantry', '法军多尔芒步兵团'], [[72, 27], 'cavalry', '法军多尔芒骑兵队'],
  [[73, 30], 'artillery', '法军东岸野炮营'], [[70, 29], 'infantry', '法军东翼步兵团'],
  [[68, 39], 'infantry', '法军蒙米拉伊前卫团'], [[69, 42], 'cavalry', '法军莫兰侦骑队'],
  [[78, 47], 'infantry', '法军塞扎讷预备团'],
]

const red: readonly Detachment[] = [
  [[18, 19], 'infantry', '德军乌尔克前卫团'], [[19, 18], 'cavalry', '德军乌尔克侦骑队'],
  [[20, 20], 'infantry', '德军林缘步兵团'], [[21, 19], 'artillery', '德军乌尔克野炮营'],
  [[19, 22], 'infantry', '德军西翼步兵团'], [[11, 12], 'infantry', '德军南特伊预备团'],
  [[40, 27], 'infantry', '德军拉费泰前卫团'], [[41, 26], 'cavalry', '德军拉费泰骑兵队'],
  [[39, 26], 'infantry', '德军北桥头步兵团'], [[40, 25], 'infantry', '德军河谷步兵团'],
  [[42, 25], 'artillery', '德军拉费泰野炮营'], [[40, 23], 'infantry', '德军萨西预备团'],
  [[41, 17], 'infantry', '德军维莱守备团'],
  [[56, 24], 'infantry', '德军蒂耶里堡前卫团'], [[55, 23], 'cavalry', '德军蒂耶里堡骑兵队'],
  [[57, 23], 'infantry', '德军河湾步兵团'], [[57, 22], 'artillery', '德军河湾炮兵营'],
  [[56, 21], 'infantry', '德军北岸预备团'], [[52, 16], 'infantry', '德军乌尔希守备团'],
  [[71, 24], 'infantry', '德军多尔芒步兵团'], [[70, 23], 'cavalry', '德军多尔芒骑兵队'],
  [[72, 23], 'infantry', '德军东翼步兵团'], [[74, 20], 'artillery', '德军东岸野炮营'],
  // 一支机动纵队已深入南岸，向蒙米拉伊靠近。
  [[65, 38], 'cavalry', '德军莫兰侦骑队'], [[65, 35], 'infantry', '德军莫兰先遣团'],
  [[67, 13], 'artillery', '德军费尔预备炮营'],
]

function terrainRegion(column: number, row: number, [[x, y], rx, ry, angle]: Region) {
  const dx = column - x + (row % 2 === 0 ? 0.5 : 0)
  const dy = row - y
  const sine = Math.sin(angle)
  const cosine = Math.cos(angle)
  const u = (dx * cosine - dy * sine) / rx
  const v = (dx * sine + dy * cosine) / ry
  return u * u + v * v <= 1
}

function axial([column, row]: Point): Point {
  const r = row - 1
  return [column - 1 - Math.floor(r / 2), r]
}

function trace(route: Route, visit: (cell: number) => void) {
  visit(index(route[0]))
  for (let i = 1; i < route.length; i++) {
    const [q0, r0] = axial(route[i - 1])
    const [q1, r1] = axial(route[i])
    const dq = q1 - q0
    const dr = r1 - r0
    const steps = Math.max(Math.abs(dq), Math.abs(dr), Math.abs(dq + dr))
    for (let step = 1; step <= steps; step++) {
      // 取最近的六角格，保证弯曲的道路和水系逐格相连。
      const q = q0 + dq * step / steps
      const r = r0 + dr * step / steps
      const s = -q - r
      let a = Math.round(q)
      let b = Math.round(r)
      const c = Math.round(s)
      if (Math.abs(a - q) > Math.max(Math.abs(b - r), Math.abs(c - s))) a = -b - c
      else if (Math.abs(b - r) > Math.abs(c - s)) b = -a - c
      visit(b * width + a + Math.floor(b / 2))
    }
  }
}

function deployment(side: Side, group: readonly Detachment[]): Unit[] {
  return group.map(([point, kind, name], n) => ({
    id: (side === 'blue' ? 'b' : 'r') + (n + 1),
    name, side, kind, at: index(point),
    hp: 100, morale: 100, supply: 100, path: null, progress: 0, fighting: false,
  }))
}

function makeCampaign(): Scenario {
  const cells = Array.from({ length: width * height }, (_, at): Cell => {
    const column = at % width + 1
    const row = Math.floor(at / width) + 1
    if (forests.some(region => terrainRegion(column, row, region))) return { terrain: 'forest' }
    if (hills.some(region => terrainRegion(column, row, region))) return { terrain: 'hill' }
    return { terrain: 'plain' }
  })

  const fieldWorks: readonly Route[] = [
    [[18, 18], [20, 18]], [[15, 23], [15, 24]], [[38, 26], [39, 26]], [[39, 31], [40, 31]],
    [[54, 23], [55, 23]], [[54, 28], [55, 28]], [[70, 22], [71, 22]], [[72, 28], [73, 28]],
  ]
  for (const route of fieldWorks) trace(route, at => { cells[at].terrain = 'trench' })
  for (const route of rivers) trace(route, at => { cells[at].terrain = 'river' })
  for (const route of roads) trace(route, at => {
    const cell = cells[at]
    if (cell.terrain === 'river') cell.terrain = 'bridge'
    cell.road = true
  })
  for (const [point, name, owner, townLevel] of posts) {
    const cell = cells[index(point)]
    cell.name = name
    if (owner !== undefined) {
      if (cell.terrain !== 'bridge' && cell.terrain !== 'river') {
        cell.terrain = 'town'
        cell.townLevel = townLevel
      }
      cell.objective = true
      cell.owner = owner
    }
  }
  return {
    name: '马恩河大会战', width, height, cells,
    units: [...deployment('blue', blue), ...deployment('red', red)],
  }
}

export const grandCampaign: Scenario = makeCampaign()
