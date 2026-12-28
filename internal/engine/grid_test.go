package engine

import (
	"math/rand/v2"
	"reflect"
	"slices"
	"testing"
)

// 将大量同耗时节点交错入堆、出堆，与逐项排序的结果对照。
func TestFrontierOrdering(t *testing.T) {
	rng := rand.New(rand.NewPCG(96, 64))
	var q frontier
	var expected []waypoint
	for round := 0; round < 32; round++ {
		for range 96 {
			v := waypoint{at: rng.IntN(96 * 64), cost: rng.IntN(32)}
			q.push(v)
			expected = append(expected, v)
		}
		slices.SortFunc(expected, func(a, b waypoint) int {
			if a.cost != b.cost {
				return a.cost - b.cost
			}
			return a.at - b.at
		})
		count := min(80, len(expected))
		if round == 31 {
			count = len(expected)
		}
		for _, want := range expected[:count] {
			if got := q.pop(); got != want {
				t.Fatalf("Unexpected minimum %v, expected %v", got, want)
			}
		}
		expected = expected[count:]
	}
}

func testBoard() Scenario {
	m := Scenario{Name: "演习场", Width: 8, Height: 6, Cells: make([]Cell, 48)}
	for i := range m.Cells {
		m.Cells[i].Terrain = "plain"
	}
	m.Cells[27].Objective = true
	m.Units = []Unit{
		{ID: "b", Name: "蓝军", Side: "blue", Kind: "infantry", At: 0, HP: 100, Morale: 100, Supply: 100},
		{ID: "r", Name: "红军", Side: "red", Kind: "infantry", At: 47, HP: 100, Morale: 100, Supply: 100},
	}
	return m
}

func issue(t *testing.T, s *State, index, target int) {
	t.Helper()
	u := s.Units[index]
	if err := s.Order(u.Side, u.ID, target); err != nil {
		t.Fatal(err)
	}
}

func advance(t *testing.T, s *State, minutes int) {
	t.Helper()
	for range minutes {
		s.Step("")
		if err := ValidateState(s); err != nil {
			t.Fatalf("Invalid state at minute %d: %v", s.Minute, err)
		}
	}
}

func TestMarneMap(t *testing.T) {
	m := DefaultScenario()
	if err := Validate(m); err != nil {
		t.Fatal(err)
	}
	if m.Width != 21 || m.Height != 14 || len(m.Units) != 12 {
		t.Fatal("Unexpected dimensions or deployment")
	}
	counts := make(map[string]int)
	for _, u := range m.Units {
		x, y := u.At%m.Width, u.At/m.Width
		if m.Cells[u.At].Name != "" || (u.Side == "blue") != (y >= 7) {
			t.Errorf("Unexpected deployment at %d,%d", x, y)
		}
		counts[u.Side+u.Kind]++
	}
	for _, side := range []string{"blue", "red"} {
		if counts[side+"infantry"] != 3 || counts[side+"cavalry"] != 2 || counts[side+"artillery"] != 1 {
			t.Errorf("Unexpected army composition: %v", counts)
		}
	}
	center := 7*m.Width + 10
	if c := m.Cells[center]; !c.Objective || c.Owner != "" || c.Terrain != "bridge" || c.Name != "拉费泰桥" {
		t.Fatal("Central bridge should be neutral")
	}
	// 从中央桥检查整张道路网，避免道路断头或跨越无桥河面。
	roads := map[int]bool{center: true}
	queue := []int{center}
	for len(queue) > 0 {
		m.neighbors(queue[0], func(i int) {
			if m.Cells[i].Road && !roads[i] {
				queue = append(queue, i)
				roads[i] = true
			}
		})
		queue = queue[1:]
	}
	owners := make(map[string]int)
	var bridges []int
	for i, c := range m.Cells {
		if c.Road && (!roads[i] || !m.passable(i)) {
			t.Errorf("Broken road at %d,%d", i%m.Width, i/m.Width)
		}
		if c.Objective {
			owners[c.Owner]++
			if !c.Road || c.Name == "" {
				t.Errorf("Unmarked objective at %d", i)
			}
		}
		if c.Terrain == "bridge" {
			bridges = append(bridges, i)
		}
	}
	if owners["blue"] != 2 || owners["red"] != 2 || owners[""] != 1 || len(bridges) != 3 {
		t.Fatalf("Invalid objectives or crossings: %v %v", owners, bridges)
	}
	for _, at := range bridges {
		m.Cells[at].Terrain = "river"
	}
	if p := m.route(&m.Units[0], m.Units[6].At, m.occupancy()); p != nil {
		t.Errorf("Unbridged Marne should block all crossings: %v", p)
	}
}

func TestOddRNeighborsAndDistance(t *testing.T) {
	m := testBoard()
	for at := range m.Cells {
		var adjacent []int
		m.neighbors(at, func(i int) {
			if i < 0 || i >= len(m.Cells) || slices.Contains(adjacent, i) {
				t.Fatalf("Bad neighbor of %d: %d", at, i)
			}
			adjacent = append(adjacent, i)
		})
		for i := range m.Cells {
			if m.distance(at, i) != m.distance(i, at) || (m.distance(at, i) == 1) != slices.Contains(adjacent, i) {
				t.Fatalf("Inconsistent distance from %d to %d", at, i)
			}
		}
		slices.Sort(adjacent)
		want := map[int][]int{
			0: {1, 8}, 7: {6, 14, 15}, 9: {1, 2, 8, 10, 17, 18},
			17: {8, 9, 16, 18, 24, 25}, 47: {39, 46},
		}
		if expected, ok := want[at]; ok && !slices.Equal(adjacent, expected) {
			t.Fatalf("Unexpected neighbors of %d: %v", at, adjacent)
		}
	}
}

func TestTravelMinutes(t *testing.T) {
	for _, tc := range []struct {
		kind, terrain    string
		fromRoad, toRoad bool
		duration         int
	}{
		{"infantry", "plain", false, false, 24},
		{"cavalry", "plain", false, false, 14},
		{"artillery", "plain", false, false, 30},
		{"infantry", "forest", false, true, 36},
		{"infantry", "trench", false, false, 36},
		{"infantry", "hill", true, false, 48},
		{"cavalry", "forest", true, false, 28},
		{"cavalry", "trench", false, true, 28},
		{"cavalry", "hill", false, false, 35},
		{"artillery", "forest", false, true, 60},
		{"artillery", "trench", true, false, 60},
		{"artillery", "hill", false, false, 75},
		{"infantry", "town", true, true, 16},
		{"cavalry", "bridge", true, true, 9},
		{"artillery", "hill", true, true, 12},
	} {
		t.Run(tc.kind+"-"+tc.terrain, func(t *testing.T) {
			m := testBoard()
			m.Units[0].Kind = tc.kind
			m.Cells[27].Owner = "blue"
			m.Cells[0].Road = tc.fromRoad
			m.Cells[1] = Cell{Terrain: tc.terrain, Road: tc.toRoad}
			if got := m.travel(tc.kind, 0, 1); got != tc.duration {
				t.Fatalf("Travel took %d minutes, want %d", got, tc.duration)
			}
			s := New(m)
			issue(t, s, 0, 1)
			advance(t, s, tc.duration-1)
			u := &s.Units[0]
			if u.At != 0 || u.Progress <= 0 || u.Progress >= 1 {
				t.Fatalf("Early arrival or invalid progress: %+v", u)
			}
			advance(t, s, 1)
			if u.At != 1 || u.Progress != 0 || len(u.Path) != 0 || u.Supply != 99 {
				t.Fatalf("Expected arrival and supply cost: %+v", u)
			}
		})
	}
}

// 同一出发地与目的地，步兵走两格平原与绕行三格道路同耗时，骑兵和野炮绕行更快。
func TestTravelFastestRoute(t *testing.T) {
	m := testBoard()
	for _, at := range []int{0, 8, 9, 2} {
		m.Cells[at].Road = true
	}
	for _, tc := range []struct {
		kind           string
		minimum, total int
		path           []int
	}{
		{"infantry", 16, 48, []int{1, 2}},
		{"cavalry", 9, 27, []int{8, 9, 2}},
		{"artillery", 12, 36, []int{8, 9, 2}},
	} {
		t.Run(tc.kind, func(t *testing.T) {
			m.Units[0].Kind = tc.kind
			s := New(m)
			issue(t, s, 0, 2)
			u := &s.Units[0]
			if !slices.Equal(u.Path, tc.path) || s.marchTime(u, u.Path) != tc.total {
				t.Fatalf("Unexpected fastest route: %v", u.Path)
			}
			// 检查地图上每个终点的距离下界，避免更快的道路路线被高估。
			occupied := s.KnownOccupancy(u.Side)
			for at := range s.Cells {
				route := s.route(u, at, occupied)
				minutes := s.marchTime(u, route)
				if bound := s.distance(u.At, at) * tc.minimum; bound > minutes {
					t.Fatalf("Distance bound %d exceeded route time %d to %d", bound, minutes, at)
				}
			}
		})
	}
}

func TestOrderAndFastestRoute(t *testing.T) {
	m := testBoard()
	m.Cells[1].Terrain = "hill"
	m.Cells[7].Terrain = "river"
	for _, at := range []int{0, 2, 8, 9} {
		m.Cells[at].Road = true
	}
	m.Units = append(m.Units, Unit{ID: "b2", Name: "后队", Side: "blue", Kind: "infantry", At: 6, HP: 100})
	s := New(m)
	issue(t, s, 0, 2)
	if !slices.Equal(s.Units[0].Path, []int{8, 9, 2}) {
		t.Fatalf("Expected faster road detour, got %v", s.Units[0].Path)
	}
	advance(t, s, 8)
	before := s.Units[0]
	for _, bad := range []struct {
		side, id string
		at       int
	}{{"red", "b", -1}, {"blue", "r", 2}, {"blue", "missing", -1}, {"blue", "b", -2}, {"blue", "b", 48}, {"blue", "b", 7}, {"blue", "b", 6}} {
		if err := s.Order(bad.side, bad.id, bad.at); err == nil || !reflect.DeepEqual(before, s.Units[0]) {
			t.Errorf("Invalid order altered the march or was accepted: %v", bad)
		}
	}
	issue(t, s, 0, 9)
	if s.Units[0].Progress != 0.5 {
		t.Fatal("Reissuing the same first step lost progress")
	}
	issue(t, s, 0, 1)
	if s.Units[0].Progress != 0 {
		t.Fatal("Changed first step retained progress")
	}
	for _, target := range []int{-1, 0} {
		issue(t, s, 0, 1)
		advance(t, s, 1)
		issue(t, s, 0, target)
		if s.Units[0].Progress != 0 || len(s.Units[0].Path) != 0 {
			t.Fatal("Stop order failed")
		}
	}
}

func TestRiverAndCollision(t *testing.T) {
	m := testBoard()
	for i := 16; i < 24; i++ {
		m.Cells[i] = Cell{Terrain: "river", Road: true}
	}
	s := New(m)
	if err := s.Order("blue", "b", 32); err == nil {
		t.Fatal("Road should not turn water into a bridge")
	}
	s.Cells[19].Terrain = "bridge"
	issue(t, s, 0, 32)
	if !slices.Contains(s.Units[0].Path, 19) {
		t.Fatal("Expected route through the only bridge")
	}
	m = testBoard()
	m.Units = append(m.Units, Unit{ID: "b2", Name: "后队", Side: "blue", Kind: "infantry", At: 2, HP: 100})
	s = New(m)
	issue(t, s, 0, 1)
	issue(t, s, 2, 1)
	advance(t, s, 24)
	if (s.Units[0].At == 1) == (s.Units[2].At == 1) || len(s.Units[0].Path)+len(s.Units[2].Path) != 0 {
		t.Fatal("Friendly collision did not stop the losing unit")
	}
	m.Units[0].Kind = "cavalry"
	s = New(m)
	issue(t, s, 0, 1)
	issue(t, s, 2, 8)
	advance(t, s, 24)
	if len(s.Units[2].Path) == 0 || slices.Contains(s.Units[2].Path, 1) {
		t.Fatal("Expected reroute around new obstruction")
	}
	advance(t, s, 48)
	if s.Units[2].At != 8 {
		t.Fatal("Detour never arrived")
	}
}
