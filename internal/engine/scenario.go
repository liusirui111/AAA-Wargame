package engine

// 地形按从北到南的顺序绘制。点为平原，森、丘、壕分别用 f、h、t 表示。
// 马恩河自东向西穿过战场，三座桥把南北两岸的道路连起来。
func DefaultScenario() Scenario {
	terrain := []string{
		"ff..hhh..ff....hh..ff",
		".ff..h....ff..hhh...f",
		"...f....t.....h...f..",
		"hh...ff....t.....ff..",
		"........ff....t......",
		"..f........hh.~~=~.~~",
		"ff.....tt..~~~~..f~~.",
		"...~=~~..~=..f..f....",
		"..~~...~~~..ff....hh.",
		"~~....f.........t..hh",
		"...tt...f...h.....f..",
		"f....h......hh..ff...",
		"ff..hh..ff....t.....f",
		"..hh...fff...hhh...ff",
	}
	m := Scenario{Name: "马恩河战役", Width: 21, Height: 14}
	at := func(x, y int) int { return y*m.Width + x }
	kinds := map[rune]string{'.': "plain", 'f': "forest", 'h': "hill", 't': "trench", '~': "river", '=': "bridge"}
	for _, row := range terrain {
		for _, symbol := range row {
			m.Cells = append(m.Cells, Cell{Terrain: kinds[symbol]})
		}
	}
	roads := [][][2]int{
		{{0, 4}, {1, 4}, {2, 4}, {3, 4}, {3, 5}, {4, 6}, {5, 5}, {6, 5}, {7, 5}, {8, 5}, {9, 6}, {10, 6}, {10, 7}},
		{{6, 5}, {6, 4}, {6, 3}, {7, 2}, {7, 1}, {7, 0}},
		{{10, 6}, {10, 5}, {11, 4}, {12, 4}, {13, 4}, {13, 3}, {14, 3}, {15, 3}, {16, 4}, {17, 4}, {18, 4}, {19, 4}, {19, 3}, {20, 2}},
		{{0, 11}, {1, 10}, {2, 10}, {2, 9}, {3, 9}, {4, 8}, {4, 7}, {4, 6}},
		{{4, 8}, {4, 9}, {5, 10}, {6, 10}, {6, 11}, {7, 11}, {8, 11}, {9, 10}, {10, 10}, {10, 9}, {11, 8}, {10, 7}},
		{{11, 8}, {11, 9}, {12, 9}, {13, 9}, {14, 8}, {14, 7}, {15, 6}, {16, 6}, {16, 5}, {16, 4}},
		{{13, 9}, {14, 9}, {15, 10}, {16, 10}, {17, 10}, {17, 11}, {18, 11}, {19, 12}, {20, 12}},
	}
	for _, road := range roads {
		for _, p := range road {
			m.Cells[at(p[0], p[1])].Road = true
		}
	}
	town := func(x, y int, name, owner string, level int) {
		m.Cells[at(x, y)] = Cell{Terrain: "town", Road: true, Name: name, Owner: owner, Objective: owner != "", TownLevel: level}
	}
	town(4, 8, "莫城", "blue", 3)
	town(13, 9, "蒙米拉伊", "blue", 2)
	town(6, 5, "利济", "red", 2)
	town(16, 4, "蒂耶里堡", "red", 3)
	m.Cells[at(10, 7)] = Cell{Terrain: "bridge", Road: true, Name: "拉费泰桥", Objective: true}
	town(1, 4, "达马尔坦", "", 0)
	town(7, 1, "维莱科特雷", "", 0)
	town(7, 11, "库洛米耶", "", 0)
	town(19, 4, "多尔芒", "", 0)

	deploy := func(id, name, side, kind string, x, y int) {
		m.Units = append(m.Units, Unit{
			ID: id, Name: name, Side: side, Kind: kind, At: at(x, y),
			HP: 100, Morale: 100, Supply: 100,
		})
	}
	deploy("b1", "法军第六军", "blue", "infantry", 2, 9)
	deploy("b2", "英军远征军", "blue", "infantry", 6, 10)
	deploy("b3", "法军第五军", "blue", "infantry", 14, 9)
	deploy("b4", "法军骑兵旅", "blue", "cavalry", 4, 9)
	deploy("b5", "英军骑兵旅", "blue", "cavalry", 10, 10)
	deploy("b6", "协约野战炮群", "blue", "artillery", 11, 11)
	deploy("r1", "德军第二军", "red", "infantry", 5, 4)
	deploy("r2", "德军第三军", "red", "infantry", 12, 4)
	deploy("r3", "德军第九军", "red", "infantry", 17, 4)
	deploy("r4", "德军近卫骑兵旅", "red", "cavalry", 8, 5)
	deploy("r5", "德军第一骑兵旅", "red", "cavalry", 14, 3)
	deploy("r6", "德军野战炮群", "red", "artillery", 10, 3)
	return m
}
