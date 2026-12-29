package engine

import (
	"fmt"
	"maps"
	"os"
	"reflect"
	"slices"
	"testing"
)

func TestDeploymentLaFerte(t *testing.T) {
	if os.Getenv("WARGAME_AI_GRAND") != "1" {
		t.Skip("Requires WARGAME_AI_GRAND=1 and Node 24")
	}
	m := aiMeasuredField(t)
	ids := []string{"b7", "b8", "b9", "b10", "b11", "b13"}
	bridge := campaignCell(40, 28)
	for _, y := range []int{27, 26, 25} {
		s := New(m)
		line := campaignLine(39, y)
		campaignCommand(t, s, "blue", ArmyOrder{ArmyID: 1, Action: "attack", UnitIDs: ids, Line: line})
		for _, id := range ids {
			u := campaignUnit(t, s, id)
			if len(u.Path) > 15 || (u.Kind != "artillery" && !slices.Contains(u.Path, bridge)) {
				t.Errorf("Row %d: %s missed local crossing: %v", y, id, u.Path)
			}
			t.Logf("Row %d: %s opening steps=%d", y, id, len(u.Path))
		}
		advance(t, s, 8)
		for _, id := range []string{"b8", "b9"} {
			u := campaignUnit(t, s, id)
			if !slices.Contains(u.Path, bridge) {
				t.Fatalf("Row %d: %s abandoned the queue at minute 8", y, id)
			}
		}
		advance(t, s, 8)
		if campaignUnit(t, s, "b7").At != bridge {
			t.Fatal("Vanguard failed to reach La Ferte")
		}
	}
}

// 两座桥之间是连续河面，前队占据近桥，后队到达桥南一格。
func bridgeColumn() (*State, *Army) {
	s, a := deploymentField(16, 8)
	for i := 16; i < 24; i++ {
		s.Cells[i].Terrain = "river"
	}
	s.Cells[16].Terrain = "bridge"
	s.Cells[23].Terrain = "bridge"
	a.Mode = "attack"
	a.Offensive = []int{32, 33}
	return s, a
}

func TestDeploymentBridgeQueue(t *testing.T) {
	s, a := bridgeColumn()
	s.deployArmy(a)
	if !slices.Equal(s.Units[1].Path, []int{16, 24, 33}) {
		t.Fatalf("Expected short route through moving column: %v", s.Units[1].Path)
	}
	advance(t, s, 24)
	if s.Units[0].At != 24 || s.Units[1].At != 8 || s.Units[1].Progress != 1 {
		t.Fatal("Rear unit entered a bridge before it was clear")
	}
	// 过桥耗时已经付清，前队离开的下一分钟才能占用桥格。
	advance(t, s, 1)
	if s.Units[1].At != 16 || s.Units[1].Progress != 0 {
		t.Fatal("Rear unit lost its paid march when the bridge cleared")
	}
	advance(t, s, 23)
	if s.Units[0].At != 32 || s.Units[1].At != 16 {
		t.Fatal("Column failed to advance in order")
	}
	advance(t, s, 48)
	if s.Units[1].At != 33 {
		t.Fatal("Column did not clear crossing")
	}
}

func TestDeploymentRejectsBlockedQueues(t *testing.T) {
	for _, reason := range []string{"combat", "manual", "stationary", "cycle", "nearby crossing"} {
		t.Run(reason, func(t *testing.T) {
			s, a := bridgeColumn()
			s.Units[0].setPath([]int{24, 32})
			s.Units[1].setPath([]int{16, 24, 33})
			switch reason {
			case "combat":
				s.Units[2].At = 24
			case "manual":
				a.Manual = []string{"p0"}
			case "stationary":
				s.Units[0].setPath(nil)
			case "cycle":
				s.Units[0].setPath([]int{8, 0})
			case "nearby crossing":
				s.Cells[17].Terrain = "bridge"
				// 由部署器在等时的空桥和借道路线之间选择，不能预先指定走哪座桥。
				s.Units[1].setPath(nil)
				s.deployArmy(a)
			}
			s.Step("")
			if reason == "cycle" {
				if s.Units[0].Progress == 0 && s.Units[1].Progress == 0 {
					t.Fatal("Both members waited on each other")
				}
				return
			}
			route := s.Units[1].Path
			if reason == "manual" || reason == "stationary" {
				if !slices.Equal(route, []int{16, 24, 33}) || s.Units[1].At != 8 || s.Units[1].Progress != 1.0/48 {
					t.Fatalf("Expected transit through the friendly bridge, got %+v", s.Units[1])
				}
				return
			}
			want := 23
			if reason == "nearby crossing" {
				want = 17
			}
			if !slices.Contains(route, want) || slices.Contains(route, 16) || s.Units[1].Progress == 0 {
				t.Fatalf("Expected a detour over bridge %d, got %v", want, route)
			}
		})
	}
}

func deploymentField(positions ...int) (*State, *Army) {
	m := testBoard()
	m.Cells[27].Objective = false
	m.Cells[7].Objective = true
	a := Army{ID: 1, Side: "blue", Mode: "defend"}
	blue, red := m.Units[0], m.Units[1]
	m.Units = nil
	for i, at := range positions {
		u := blue
		u.ID = fmt.Sprintf("p%d", i)
		u.At = at
		m.Units = append(m.Units, u)
		a.Members = append(a.Members, u.ID)
	}
	m.Units = append(m.Units, red)
	s := New(m)
	s.Armies = []Army{a}
	return s, &s.Armies[0]
}

func TestDeploymentSpreadAndProgress(t *testing.T) {
	s, a := deploymentField(0, 3, 6)
	a.Front = []int{16, 17, 18, 19, 20, 21, 22}
	s.deployArmy(a)
	want := map[string]int{"p0": 16, "p1": 19, "p2": 22}
	if !maps.Equal(a.Targets, want) {
		t.Fatalf("Expected dispersed line, got %v", a.Targets)
	}
	for range 5 {
		s.Step("")
	}
	for i := range 3 {
		if s.Units[i].Progress <= 0 {
			t.Fatal("No marching progress")
		}
	}
	before := s.ViewFor("blue")
	s.deployArmy(a)
	if !reflect.DeepEqual(before, s.ViewFor("blue")) {
		t.Fatal("Replanning changed a march in progress")
	}
	advance(t, s, 60)
	for i := range 3 {
		u := s.Units[i]
		if u.At != want[u.ID] || len(u.Path) != 0 || u.Stance != "dig" || u.Until > 80 {
			t.Fatalf("Expected stable entrenchment: %+v", u)
		}
	}
	if err := ValidateState(s); err != nil {
		t.Fatal(err)
	}
}

func TestDeploymentRedistributesAfterLoss(t *testing.T) {
	s, a := deploymentField(16, 19, 22)
	a.Front = []int{16, 17, 18, 19, 20, 21, 22}
	s.deployArmy(a)
	s.Units = s.Units[1:]
	a.Members = a.Members[1:]
	delete(a.Targets, "p0")
	advance(t, s, 5)
	if !maps.Equal(a.Targets, map[string]int{"p1": 16, "p2": 22}) {
		t.Fatalf("Uncovered flank after loss: %v", a.Targets)
	}
}

func TestDeploymentRallyAndResume(t *testing.T) {
	s, a := deploymentField(0, 1, 2, 3, 4, 5, 6, 8, 9)
	a.Front = []int{27}
	s.Cells[26].Terrain = "river"
	s.deployArmy(a)
	taken := make(map[int]bool)
	for _, id := range a.Members {
		at, ok := a.Targets[id]
		if !ok || !s.passable(at) || taken[at] || s.distance(27, at) > 2 {
			t.Fatalf("Expected a compact rally without overlap: %v", a.Targets)
		}
		taken[at] = true
	}
	if !taken[27] {
		t.Fatal("Rally center was not assigned")
	}
	if err := s.Order("blue", "p6", 14); err != nil {
		t.Fatal(err)
	}
	advance(t, s, 30)
	if _, ok := a.Targets["p6"]; ok || s.Units[6].At != 14 {
		t.Fatal("Individual order lost during refresh")
	}
	if err := s.CommandArmy("blue", ArmyOrder{ArmyID: 1, Action: "resume"}); err != nil {
		t.Fatal(err)
	}
	if _, ok := a.Targets["p6"]; !ok || len(a.Manual) != 0 {
		t.Fatal("Resume did not return detachment to army")
	}
	advance(t, s, 300)
	for _, u := range s.Units {
		if u.Side == a.Side && (u.At != a.Targets[u.ID] || s.distance(27, u.At) > 2 || u.Stance != "dig") {
			t.Fatalf("Rally stalled: %s at %d, assigned %d, path %v", u.ID, u.At, a.Targets[u.ID], u.Path)
		}
	}
}

func TestDeploymentReserveFillsGap(t *testing.T) {
	s, a := deploymentField(18, 19, 20, 11)
	a.Front = []int{18, 19, 20}
	s.deployArmy(a)
	if len(a.Targets) != 4 || a.Targets["p3"] != 11 {
		t.Fatalf("Invalid reserve positions: %v", a.Targets)
	}
	s.Units = slices.Delete(s.Units, 1, 2)
	a.Members = slices.Delete(a.Members, 1, 2)
	s.deployArmy(a)
	if !maps.Equal(a.Targets, map[string]int{"p0": 18, "p2": 20, "p3": 19}) || s.Units[2].Stance != "" || !slices.Equal(s.Units[2].Path, []int{19}) {
		t.Fatalf("Reserve did not relieve the missing garrison: %v", a.Targets)
	}
}

func TestDeploymentAttackAndArtillery(t *testing.T) {
	s, a := deploymentField(8, 4)
	s.Units[1].Kind = "artillery"
	s.Units[2].At = 25
	s.refreshObservation()
	a.Mode = "attack"
	a.Front = []int{0, 1, 2, 3, 4, 5}
	a.Offensive = []int{24, 25, 26, 27, 28, 29}
	if !s.Vision("blue")[25] || s.Units[0].Fighting {
		t.Fatal("Expected a visible but distant enemy")
	}
	s.deployArmy(a)
	if a.Targets["p0"] != 25 {
		t.Fatalf("Attack missed the visible enemy: %v", a.Targets)
	}
	gun, ok := a.Targets["p1"]
	if !ok || gun/8 > 1 || s.distance(gun, 25) > 3 {
		t.Fatalf("Expected artillery support from the near bank: %v", a.Targets)
	}
}

func TestDeploymentBridgeAndFog(t *testing.T) {
	run := func(enemy int) []int {
		s, a := deploymentField(0)
		for at := 16; at < 24; at++ {
			s.Cells[at].Terrain = "river"
		}
		s.Cells[21].Terrain = "bridge"
		s.Units[1].At = enemy
		a.Mode = "attack"
		a.Offensive = []int{16, 24}
		s.refreshObservation()
		if s.Vision("blue")[enemy] {
			t.Fatal("Unexpected enemy observation")
		}
		s.deployArmy(a)
		path := s.Units[0].Path
		if !slices.Contains(path, 21) || a.Targets["p0"] != 24 {
			t.Fatalf("Expected route over bridge: %v", path)
		}
		return path
	}
	if !slices.Equal(run(21), run(47)) {
		t.Fatal("Planner reacted to invisible occupation")
	}
}

func TestDeploymentPreservesOverrides(t *testing.T) {
	s, a := deploymentField(0, 2, 4, 6)
	a.Front = []int{24, 25, 26, 27}
	a.Manual = []string{"p0"}
	s.Units[0].setPath([]int{1})
	s.Units[1].Fighting = true
	s.Units[2].Stance = "withdraw"
	s.Units[2].setPath([]int{5})
	before := slices.Clone(s.Units[:3])
	s.deployArmy(a)
	if !reflect.DeepEqual(before, s.Units[:3]) || len(a.Targets) != 1 || len(s.Units[3].Path) == 0 {
		t.Fatalf("Manual or engaged unit reassigned: %v", a.Targets)
	}
}

func TestDeploymentReopensShortCrossing(t *testing.T) {
	s, a := deploymentField(0)
	// 相隔两格能观察桥上敌军，尚未进入步兵交火距离。
	s.Units[1].At = 16
	a.Mode = "attack"
	a.Offensive = []int{24}
	for at := 17; at < 23; at++ {
		s.Cells[at].Terrain = "river"
	}
	s.Cells[16].Terrain = "bridge"
	s.Cells[23].Terrain = "bridge"
	s.refreshObservation()
	if !s.Vision("blue")[16] || s.Units[0].Fighting {
		t.Fatal("Expected a visible enemy outside contact range")
	}
	s.deployArmy(a)
	if !slices.Contains(s.Units[0].Path, 23) || slices.Contains(s.Units[0].Path, 16) {
		t.Fatal("Occupied crossing did not cause a detour")
	}
	s.Units[1].At = 47
	s.Minute = 15
	s.refreshObservation()
	s.deployArmy(a)
	if !slices.Equal(s.Units[0].Path, []int{8, 16, 24}) {
		t.Fatalf("Failed to resume advance over the nearer bridge: %v", s.Units[0].Path)
	}
}

func deploymentArmies() *State {
	s := New(aiLargeField())
	for i := range 8 {
		a := Army{ID: i + 1, Side: "blue", Mode: "attack"}
		for j := i; j < 27; j += 8 {
			a.Members = append(a.Members, s.Units[j].ID)
		}
		for j := range 10 {
			a.Offensive = append(a.Offensive, 24*s.Width+i*10+j)
		}
		s.Armies = append(s.Armies, a)
	}
	return s
}

func TestDeploymentLargeAdvance(t *testing.T) {
	s := deploymentArmies()
	for i := range s.Armies {
		s.deployArmy(&s.Armies[i])
	}
	// 各军从横跨整幅地图的纵队出发，预留最远一支部队横移所需的时间。
	advance(t, s, 1900)
	arrivals := 0
	for _, a := range s.Armies {
		for _, u := range s.Units {
			if slices.Contains(a.Members, u.ID) {
				if at, ok := a.Targets[u.ID]; ok && u.At == at && s.distance(at, a.Offensive[0]) <= 12 {
					arrivals++
				} else {
					t.Logf("Pending %s at %d target %d path %d", u.ID, u.At, a.Targets[u.ID], len(u.Path))
				}
			}
		}
	}
	t.Logf("Eight armies: %d of 27 arrived by minute %d", arrivals, s.Minute)
	if arrivals != 27 {
		t.Fatal("Too many stalled units")
	}
}

func BenchmarkDeploymentEightArmies(b *testing.B) {
	s := deploymentArmies()
	plan := func() {
		for i := range s.Armies {
			s.deployArmy(&s.Armies[i])
		}
	}
	plan()
	b.ReportAllocs()
	for b.Loop() {
		plan()
	}
}
