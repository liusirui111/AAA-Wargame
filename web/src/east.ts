import type { Cell, Kind, Scenario, Side, Unit } from './types'
import { neighbors } from './map/geometry.ts'

// 东线采用战区示意比例。坐标从左上角第 1 列第 1 行起算，向东、向南递增。
const width = 96, height = 64
type XY = readonly [number, number]
type Path = readonly XY[]
type Place = readonly [number, number, string, number, 'hq'?]
type Corps = readonly [number, number, Kind, string]
type Area = readonly [number, number, number, number, number]
const at = ([x, y]: XY) => (y - 1) * width + x - 1

// 两侧各有十五个胜利点城市，三座中枢决定战争能否继续。军团、城市权重与防区均为游戏设定。
const centralPowers: readonly Place[] = [
  [33, 16, '柯尼斯堡', 5, 'hq'], [14, 29, '波森', 5, 'hq'], [29, 44, '克拉科夫', 5, 'hq'],
  [22, 18, '但泽', 4], [23, 24, '托恩', 3], [31, 20, '阿伦施泰因', 3],
  [38, 16, '因斯特堡', 3], [42, 17, '贡宾嫩', 2], [29, 23, '坦能堡', 2],
  [15, 36, '布雷斯劳', 4], [24, 40, '卡托维茨', 2], [35, 45, '塔尔努夫', 2],
  [42, 46, '普热梅希尔', 4], [49, 46, '伦贝格', 4], [55, 54, '切尔诺维茨', 2],
]
const russia: readonly Place[] = [
  [47, 15, '科夫诺', 5, 'hq'], [36, 30, '华沙', 5, 'hq'], [60, 41, '罗夫诺', 5, 'hq'],
  [54, 5, '里加', 3], [55, 15, '维尔纳', 4], [47, 22, '格罗德诺', 3],
  [66, 21, '明斯克', 3], [43, 26, '比亚韦斯托克', 3], [49, 32, '布列斯特', 4],
  [29, 34, '罗兹', 3], [42, 38, '卢布林', 3], [52, 37, '科韦利', 2],
  [57, 44, '杜布诺', 2], [61, 52, '卡缅涅茨', 2], [82, 42, '基辅', 3],
]

// 海岸按列控制，东南角另设黑海河口。海格与河水共享通行约束，不允许筑桥入海。
const coast = [16,16,16,15,15,14,14,15,14,14,14,14,13,13,14,14,14,14,15,15,16,17,17,17,16,16,16,15,15,15,14,13,14,14,14,13,12,12,12,11,9,8,7,6,6,4,3,1,1,1,2,3,4,4,3,2,1,1]
const sea = (x: number, y: number) =>
  y <= (coast[x - 1] ?? 0) || (x > 74 && y >= 64 - Math.floor((x - 75) * 0.29) + Math.round(1.5 * Math.sin(x * 0.4)))

const rivers: readonly Path[] = [
  // 奥得河、瓦尔塔河、维斯瓦河、纳雷夫河与西布格河。
  [[2,16],[4,20],[5,28],[9,31],[10,34],[14,36],[17,37],[21,42],[20,46]],
  [[5,28],[10,26],[15,28],[15,31],[20,31],[23,34],[25,37]],
  [[23,17],[22,20],[24,24],[29,26],[31,28],[35,29],[37,31],[38,35],[37,38],[33,42],[29,43],[25,43],[22,45]],
  [[35,29],[38,27],[38,25],[42,24],[44,25],[47,25]],
  [[38,27],[41,29],[45,30],[48,32],[48,36],[47,38],[49,42],[49,44]],
  // 涅曼河、道加瓦河和马祖里湖群。
  [[38,12],[42,13],[46,14],[46,16],[48,18],[46,21],[46,23],[51,23],[56,22],[61,20]],
  [[54,4],[55,6],[59,7],[63,9],[68,9],[76,7],[80,4],[82,1]],
  [[35,19],[35,21],[36,22],[35,24]], [[38,20],[37,21],[37,23]], [[40,19],[40,20]],
  // 普里皮亚季湿地把中央和西南两个方向隔开，桥头是南北调兵的关键。
  [[51,35],[54,34],[57,34],[60,33],[65,34],[69,32],[74,33],[79,35]],
  [[81,1],[83,7],[80,12],[82,18],[79,23],[77,29],[79,35],[82,38],[83,42],[88,45],[91,49],[92,53],[89,59]],
  [[40,46],[45,50],[49,49],[52,51],[55,50],[59,51],[62,55],[67,57],[70,62],[73,64]],
  [[35,42],[39,41],[41,44],[41,47],[39,49]],
  [[60,47],[66,46],[71,49],[75,51],[78,55],[82,58],[85,62]],
]

const roads: readonly Path[] = [
  // 北线干路与纵贯铁路走廊。
  [[4,29],[14,29],[18,26],[23,24],[24,21],[22,18],[27,17],[33,16],[38,16],[42,17],[47,15],[55,15],[61,19],[66,21],[74,18],[81,17],[91,16]],
  [[33,16],[32,18],[31,20],[29,23],[23,24]],
  [[31,20],[36,19],[38,16]], [[31,20],[34,23],[40,24],[43,26],[47,22],[47,15]],
  [[42,17],[43,21],[47,22],[55,15],[60,11],[63,9],[54,5],[48,8],[47,15]],
  [[29,23],[32,25],[36,30],[43,26],[49,32]],
  [[47,22],[52,25],[60,25],[66,21],[69,27],[67,33],[70,39],[82,42]],
  // 波兰突出部、维斯瓦河谷与后方集结地。
  [[14,29],[19,29],[23,30],[26,32],[29,34],[32,33],[36,30],[40,31],[45,33],[49,32],[57,32],[61,30],[66,21]],
  [[23,24],[25,28],[31,28],[36,30],[37,34],[42,38],[45,41],[49,46]],
  [[15,36],[20,35],[24,35],[29,34],[31,37],[33,40],[35,45]],
  [[14,29],[15,36],[19,39],[24,40],[29,44],[35,45],[42,46],[49,46],[54,46],[57,44],[60,41],[68,40],[74,43],[82,42],[94,47]],
  [[24,40],[27,38],[29,34]], [[29,44],[33,42],[37,39],[42,38],[48,38],[52,37],[60,41]],
  [[42,46],[41,42],[42,38],[47,34],[49,32],[52,37],[50,42],[49,46]],
  // 西南方向及喀尔巴阡各山口。
  [[52,37],[55,33],[60,31],[61,30]], [[60,41],[62,37],[61,30]],
  [[49,46],[51,50],[55,54],[61,52],[66,50],[71,47],[75,43]],
  [[57,44],[61,48],[61,52],[69,56],[78,60]],
  [[55,54],[48,55],[43,58],[32,57],[24,59],[11,55],[5,50],[7,44],[15,36]],
  [[42,46],[40,51],[36,53],[32,57]], [[29,44],[28,50],[24,53],[24,59]],
  [[24,40],[18,44],[11,48],[5,50]], [[15,36],[7,33],[4,29],[5,22],[13,19],[22,18]],
  [[66,21],[76,21],[77,29],[82,33],[82,42]], [[63,9],[70,13],[74,18]],
]
const highlands: readonly Area[] = [
  [12,40,11,3,-0.35],[19,46,13,3,0.32],[25,49,12,3,0.12],[35,51,12,3,0.32],
  [45,54,12,3,0.4],[52,58,7,3,0.76],[54,64,7,3,1.26],[14,54,11,2,0.35],
  [35,38,5,3,-0.46],[52,45,8,3,-0.37],[60,50,7,6,0.34],[70,45,11,3,-0.41],
  [32,20,6,2,-0.30],[42,21,5,2,-0.2],[55,19,8,3,0.32],[70,20,12,3,0.04],[76,12,7,3,-0.66],
]
const woods: readonly Area[] = [
  [4,25,5,4,0.7],[16,21,5,2,0.24],[28,19,4,2,0.3],[36,22,4,3,-0.2],[41,22,4,1,-0.67],
  [50,13,7,3,-0.51],[58,4,4,2,-0.6],[63,16,7,4,0.71],[73,8,6,3,0.3],[81,14,5,3,-0.5],
  [9,32,4,3,-0.5],[24,30,4,1,0.3],[25,37,4,2,-0.89],[32,32,4,1,-0.6],[40,28,2,3,0.6],
  [47,28,4,2,-0.32],[52,21,3,2,-0.66],[57,27,7,3,-0.67],[70,29,9,5,-0.32],[86,29,7,4,0.32],
  [50,35,5,2,-0.1],[59,34,10,3,0.13],[69,35,9,3,0.06],[76,37,6,3,0.32],[57,39,4,2,0.36],
  [37,42,5,2,-0.45],[44,39,3,2,0.74],[76,42,4,3,-0.74],[90,24,5,4,-0.23],[88,9,5,3,-0.3],
  [20,44,7,3,0.3],[28,48,6,2,0.16],[40,49,6,2,0.62],[45,53,5,2,0.52],[48,59,4,2,0.88],
  [13,59,6,2,0.1],[31,62,7,3,0.21],[71,51,5,2,-0.34],[85,54,4,3,0.48],[63,57,6,2,0.65],
]

// 东普鲁士、波兰突出部和加利西亚各十支。给每方留两个初始征兵名额。
const russians: readonly Corps[] = [
  [45,17,'infantry','俄军涅曼前卫师'],[45,18,'cavalry','俄军近卫骑兵师'],
  [46,17,'infantry','俄军第 3 军步兵师'],[46,18,'artillery','俄军涅曼野炮旅'],
  [44,15,'cavalry','俄军哥萨克侦骑旅'],[47,15,'infantry','科夫诺要塞守备师'],
  [50,16,'infantry','俄军维尔纳预备师'],[42,21,'infantry','俄军苏瓦乌基步兵师'],
  [44,21,'artillery','俄军北翼重炮旅'],[54,7,'infantry','俄军波罗的海预备师'],
  [31,25,'cavalry','俄军纳雷夫骑兵师'],[32,25,'infantry','俄军奥斯特罗文卡师'],
  [33,26,'artillery','俄军纳雷夫野炮旅'],[29,25,'infantry','俄军第 15 军步兵师'],
  [27,32,'infantry','俄军罗兹前卫师'],[28,33,'cavalry','俄军波兰骑兵旅'],
  [30,33,'artillery','俄军罗兹野炮旅'],[36,30,'infantry','华沙要塞守备师'],
  [40,39,'infantry','俄军卢布林步兵师'],[49,32,'infantry','布列斯特预备师'],
  [45,44,'infantry','俄军西南方面军前卫'],[47,44,'cavalry','俄军布格骑兵师'],
  [53,45,'infantry','俄军加利西亚先遣师'],[54,44,'artillery','俄军西南野炮旅'],
  [56,44,'infantry','俄军杜布诺步兵师'],[58,52,'cavalry','俄军德涅斯特侦骑队'],
  [59,53,'infantry','俄军波多利亚步兵师'],[60,51,'artillery','俄军南翼重炮旅'],
  [61,48,'infantry','俄军沃伦预备师'],[64,44,'infantry','俄军基辅预备师'],
]
const central: readonly Corps[] = [
  [43,17,'infantry','德军东普鲁士前卫师'],[42,17,'infantry','德军贡宾嫩步兵师'],
  [41,17,'artillery','德军第 1 军野炮旅'],[42,15,'cavalry','德军东境骑兵师'],
  [40,21,'infantry','德军马祖里湖区师'],[39,21,'artillery','德军湖区重炮旅'],
  [38,18,'infantry','德军因斯特堡预备师'],[33,16,'infantry','柯尼斯堡要塞守备师'],
  [31,21,'cavalry','德军阿伦施泰因骑兵旅'],[26,18,'infantry','德军但泽预备师'],
  [29,23,'infantry','德军坦能堡守备师'],[30,23,'cavalry','德军第 8 集团军侦骑队'],
  [30,24,'artillery','德军坦能堡野炮旅'],[28,24,'infantry','德军维斯瓦步兵师'],
  [25,32,'infantry','德军卡利什步兵师'],[25,33,'cavalry','德军波森骑兵旅'],
  [23,32,'artillery','德军西里西亚野炮旅'],[24,40,'infantry','德军卡托维茨师'],
  [14,29,'infantry','德军波森预备师'],[40,41,'infantry','奥匈卢布林先遣师'],
  [42,46,'infantry','奥匈普热梅希尔守备师'],[44,45,'cavalry','奥匈加利西亚骠骑旅'],
  [49,46,'infantry','奥匈伦贝格步兵师'],[51,46,'infantry','奥匈第 11 军步兵师'],
  [50,47,'artillery','奥匈伦贝格野炮旅'],[56,53,'infantry','奥匈布科维纳步兵师'],
  [56,52,'cavalry','奥匈第 7 骑兵师'],[54,53,'artillery','奥匈山地炮兵旅'],
  [40,49,'infantry','奥匈山口预备师'],[30,45,'infantry','奥匈克拉科夫预备师'],
]
const works: readonly Path[] = [
  [[43,17],[43,18]],[[45,16],[45,17]],[[39,20],[40,21]],[[42,21],[43,21]],
  [[29,22],[30,22]],[[31,25],[32,25]],[[25,32],[25,33]],[[27,32],[27,33]],
  [[35,30],[35,31]],[[48,31],[49,31]],[[40,45],[42,45]],[[44,43],[45,43]],
  [[50,45],[51,46]],[[53,45],[54,45]],[[56,53],[57,54]],[[59,52],[60,52]],
]
const names: readonly (readonly [number, number, string])[] = [
  [19,8,'波罗的海'],[36,21,'马祖里湖群'],[31,28,'维斯瓦河'],[46,21,'涅曼河'],
  [66,33,'普里皮亚季湿地'],[79,23,'第聂伯河'],[56,50,'德涅斯特河'],
  [34,52,'喀尔巴阡山脉'],[88,62,'黑海'],[4,29,'勃兰登堡'],[32,57,'匈牙利平原'],
  [20,37,'西里西亚'],[55,46,'塔尔诺波尔'],[75,43,'日托米尔'],[63,9,'德文斯克'],
]

// 轻微扰动边缘，避免林地和山体呈等间隔圆斑。
function region(x: number, y: number, areas: readonly Area[], noise: number) {
  return areas.some(([x0, y0, rx, ry, angle]) => {
    const u = x - x0 + (y % 2 === 0 ? 0.5 : 0)
    const v = y - y0
    if (Math.abs(u) + Math.abs(v) > 2 * (rx + ry)) return false
    const s = Math.sin(angle), c = Math.cos(angle)
    return ((u * c + v * s) / rx) ** 2 + ((v * c - u * s) / ry) ** 2 < noise
  })
}

function ground(cell: number): Cell {
  const x = (cell % width) + 1, y = Math.floor(cell / width) + 1
  if (sea(x, y)) return { terrain: 'river', sea: true }
  const n = 1 + 0.23 * Math.sin(x * 2.1 + y * 1.7) + 0.18 * Math.sin(x * 1.42 - y)
  if (region(x, y, woods, n)) return { terrain: 'forest' }
  if (region(x, y, highlands, n)) return { terrain: 'hill' }
  return { terrain: 'plain' }
}

// 线段逐格选择最接近直线且距终点更近的相邻格。水路和道路使用同一套六角坐标。
function trace(path: Path, visit: (i: number) => void) {
  const xy = (n: number) => {
    const row = Math.floor(n / width)
    return [n % width + (row % 2) * 0.5, row * Math.sqrt(3) / 2] as const
  }
  let current = at(path[0])
  visit(current)
  for (const vertex of path.slice(1)) {
    const end = at(vertex), [x0, y0] = xy(current), [x1, y1] = xy(end)
    const d = (n: number) => {
      const [x, y] = xy(n)
      return (x - x1) ** 2 + (y - y1) ** 2
    }
    while (current !== end) {
      let next = -1, cost = Infinity
      const before = d(current)
      for (const n of neighbors(current, width, height)) {
        if (n < 0 || d(n) >= before - 0.001) continue
        const [x, y] = xy(n)
        const error = Math.abs((x - x0) * (y1 - y0) - (y - y0) * (x1 - x0))
        if (error < cost) {
          cost = error
          next = n
        }
      }
      if (next < 0) throw Error('Invalid route on eastern map')
      current = next
      visit(current)
    }
  }
}

// 沿河先贴岸铺路，越河优先利用已有桥梁，禁止把连续河格当作道路。
function pave(cells: Cell[], route: Path) {
  const distance = new Float64Array(cells.length)
  const prev = new Int32Array(cells.length)
  const wet = (n: number) => ['river', 'bridge'].includes(cells[n].terrain)
  const axis = (n: number) => {
    const r = Math.floor(n / width)
    return [n % width - Math.floor(r / 2), r] as const
  }
  for (let j = 1; j < route.length; j++) {
    const start = at(route[j - 1]), end = at(route[j])
    const [q, r] = axis(end)
    const estimate = (n: number) => {
      const [a, b] = axis(n)
      return 8 * Math.max(Math.abs(q - a), Math.abs(r - b), Math.abs(q + r - a - b))
    }
    distance.fill(Infinity)
    distance[start] = 0
    const open = new Map<number, number>([[start, estimate(start)]])
    while (open.size) {
      let cost = Infinity, current = -1
      for (const [idx, score] of open) {
        if (score < cost) {
          current = idx
          cost = score
        }
      }
      if (current === end) break
      open.delete(current)
      for (const next of neighbors(current, width, height)) {
        if (next < 0 || cells[next].sea || (wet(current) && wet(next))) continue
        const effort = cells[next].road ? 8 : wet(next) ? 44 : cells[next].terrain === 'hill' ? 12 : 10
        const step = distance[current] + effort
        if (step >= distance[next]) continue
        prev[next] = current
        distance[next] = step
        open.set(next, step + estimate(next))
      }
    }
    if (!Number.isFinite(distance[end])) throw Error('Disconnected road to ' + route[j].join(','))
    for (let i = end; ; i = prev[i]) {
      if (cells[i].terrain === 'river') cells[i].terrain = 'bridge'
      cells[i].road = true
      if (i === start) break
    }
  }
}

function deploy(side: Side, units: readonly Corps[]): Unit[] {
  return units.map(([x, y, kind, name], i) => ({
    nation: side === 'blue' ? 'russia' : name.startsWith('奥匈') ? 'austria' : 'germany',
    side, kind, name, id: (side === 'blue' ? 'b' : 'r') + (i + 1), at: at([x, y]),
    hp: 100, supply: 100, morale: 100, path: null, progress: 0, fighting: false,
  }))
}

function easternCampaign(): Scenario {
  const cells = Array.from({ length: width * height }, (_, i) => ground(i))
  for (const path of works) trace(path, i => { cells[i].terrain = 'trench' })
  for (const path of rivers) trace(path, i => { cells[i].terrain = 'river' })
  for (const path of roads) pave(cells, path)
  for (const [owner, cities] of [['blue', russia], ['red', centralPowers]] as const) {
    for (const [x, y, name, vp, command] of cities) {
      const i = at([x, y])
      if (cells[i].terrain === 'river' || cells[i].sea || !cells[i].road) throw Error('Invalid city: ' + name)
      cells[i] = { terrain: 'town', objective: true, name, owner, vp, road: true }
      cells[i].nation = owner === 'blue' ? 'russia' : y >= 44 ? 'austria' : 'germany'
      if (command) cells[i].hq = owner
    }
  }
  for (const [x, y, name] of names) cells[at([x, y])].name = name
  return {
    name: '东线战争', victoryTarget: 70, theater: 'east', width, height, cells,
    units: [...deploy('blue', russians), ...deploy('red', central)],
  }
}

export const easternFront: Scenario = easternCampaign()
