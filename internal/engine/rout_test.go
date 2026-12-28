package engine

import (
	"encoding/json"
	"reflect"
	"slices"
	"testing"
)

func routTown(side string) Cell {
	return Cell{Terrain: "town", Owner: side, Objective: true}
}

// 六面围攻和多门炮同时落弹，都使用同一轮开始时的兵力。
func TestRoutMassedFire(t *testing.T) {
	for _, bombard := range []bool{false, true} {
		m := landField("plain", 10, 11, 18, 20, 26, 27)
		if bombard {
			for i, at := range []int{1, 2, 3, 4, 5, 6} {
				m.Units[i+1].At, m.Units[i+1].Kind = at, "artillery"
			}
		}
		s := New(m)
		if bombard {
			for _, u := range s.Units[1:] {
				if err := s.Tactic("blue", u.ID, "barrage", 19); err != nil {
					t.Fatal(err)
				}
			}
			advance(t, s, 8)
		} else {
			for i := 1; i < len(s.Units); i++ {
				s.Units[i].XP = 100
			}
			advance(t, s, 5)
		}
		if u := s.Units[0]; u.ID != "r" || !u.Routed || u.HP != 50 || u.Disruption != 100 || u.RegroupUntil != 0 || len(s.BattleReadout("red")) != 0 {
			t.Fatalf("Healthy formation failed to break before destruction (artillery %v): %+v", bombard, u)
		}
		if !bombard {
			if s.Units[0].RoutTo != nil || len(s.Units[0].Path) > 0 {
				t.Fatal("Encircled unit escaped through enemies")
			}
			advance(t, s, 10)
			if s.Winner != "blue" {
				t.Fatal("Repeated fire could not eliminate trapped survivors")
			}
		}
	}
}

func TestRoutFirepower(t *testing.T) {
	s := New(suppliedField())
	u, v := &s.Units[0], &s.Units[1]
	last := 100
	for _, hp := range []int{100, 75, 50, 25, 10, 1} {
		u.HP = hp
		got := s.damage(u, v)
		if got >= last || got < 1 || hp == 10 && got > 3 {
			t.Fatalf("Strength %d produced %d damage after %d", hp, got, last)
		}
		last = got
	}
}

// 满员步兵短兵相接，脱离火线后应有残部能抵达城镇，再次接受命令。
func TestRoutCloseCombatAndReturn(t *testing.T) {
	m := landField("plain", 18)
	m.Cells[27].Owner = ""
	m.Cells[16] = routTown("blue")
	s := New(m)
	for s.Minute < 60 && !s.Units[1].Routed {
		advance(t, s, 5)
	}
	u := &s.Units[1]
	if !u.Routed || u.Disruption != 100 || u.HP <= 10 || u.HP >= 100 || !slices.Equal(u.Path, []int{17, 16}) {
		t.Fatalf("Ordinary infantry could not break contact while wounded: %+v", u)
	}
	hp := u.HP
	advance(t, s, 24)
	if u.At != 17 || !u.Routed || u.HP > hp || u.RegroupUntil != 0 {
		t.Fatalf("Invalid first retreat step: %+v", u)
	}
	hp = u.HP
	advance(t, s, 24)
	if u.At != 16 || u.Routed || u.HP != hp || u.RegroupUntil != s.Minute+30 {
		t.Fatalf("Invalid arrival: %+v", u)
	}
	advance(t, s, 30)
	if u.HP != hp || u.Disruption != 40 || u.RegroupUntil != 0 {
		t.Fatal("Recovery restored strength or failed to restore organization")
	}
	issue(t, s, 1, 17)
	advance(t, s, 24)
	if u.At != 17 || u.HP != hp {
		t.Fatal("Regrouped formation could not redeploy with its surviving strength")
	}
}

func TestRoutPressureAndPursuit(t *testing.T) {
	m := landField("plain", 18)
	s := New(m)
	advance(t, s, 5)
	if u := s.Units[0]; u.HP != 88 || u.Disruption != 7 {
		t.Fatalf("Opening volley changed: %+v", u)
	}
	hit := s.damage(&s.Units[1], &s.Units[0])
	wantHP := 88 - (hit - hit/2)
	wantStress := 7 + 3 + 2 + max(0, hit-10) + 2*(hit/2)
	advance(t, s, 5)
	if u := s.Units[0]; u.HP != wantHP || u.Disruption != wantStress {
		t.Fatalf("Follow-up fire did not separate casualties from suppression: %+v", u)
	}
	s = New(m)
	u := &s.Units[0]
	u.HP, u.Disruption = 4, 100
	s.startRegroup()
	s.routeBrokenUnits()
	advance(t, s, 5)
	if u.HP != 1 || !u.Routed || u.Progress <= 0 {
		t.Fatalf("Pursuit did not hurt the moving remnant: %+v", u)
	}
	advance(t, s, 5)
	if s.Winner != "blue" {
		t.Fatal("Routed formation was immune to pursuit")
	}
}

func TestRoutInTown(t *testing.T) {
	m := landField("town", 18)
	m.Cells[19] = routTown("red")
	s := New(m)
	u := &s.Units[0]
	u.Disruption = 99
	advance(t, s, 5)
	if u.At != 19 || u.Routed || u.RoutTo != nil || u.RegroupUntil != 35 || u.HP >= 100 {
		t.Fatalf("Broken defenders left a friendly town: %+v", u)
	}
	hp := u.HP
	s.Units[1].At = 0
	advance(t, s, 30)
	if u.HP != hp || u.Disruption != 40 || u.RegroupUntil != 0 {
		t.Fatal("Town recovery changed surviving strength or missed its deadline")
	}
}

func TestRoutNewlyOpenTown(t *testing.T) {
	m := testBoard()
	m.Cells[7], m.Cells[8] = routTown("blue"), routTown("blue")
	m.Cells[0].Road, m.Cells[8].Road = true, true
	guard := m.Units[0]
	guard.At, guard.ID = 8, "guard"
	m.Units = append(m.Units, guard)
	s := New(m)
	issue(t, s, 2, 16)
	u := &s.Units[0]
	u.Disruption = 100
	s.startRegroup()
	s.routeBrokenUnits()
	advance(t, s, 23)
	if u.RoutTo == nil || *u.RoutTo != 7 || u.Progress != 23.0/24 {
		t.Fatalf("Occupied town or repeated searches disrupted retreat: %+v", u)
	}
	advance(t, s, 1)
	if u.RoutTo == nil || *u.RoutTo != 8 || u.At != 1 || u.Progress != 0 {
		t.Fatalf("Newly open town was ignored: %+v", u)
	}
	advance(t, s, 24)
	if u.At != 8 || u.RegroupUntil != s.Minute+30 {
		t.Fatalf("Reopened town was not reached: %+v", u)
	}
}

func TestRoutPreserveSpentTime(t *testing.T) {
	m := testBoard()
	m.Cells[1], m.Cells[8], m.Cells[3] = routTown(""), routTown(""), routTown("blue")
	m.Cells[0].Road, m.Cells[8].Road = true, true
	s := New(m)
	u := &s.Units[0]
	u.Disruption = 100
	s.startRegroup()
	s.routeBrokenUnits()
	advance(t, s, 18)
	// 新近控制的两座城从零出发分别需要二十四、十六分钟，首格已走十八分钟。
	s.Cells[1].Owner, s.Cells[8].Owner = "blue", "blue"
	advance(t, s, 1)
	if u.RoutTo == nil || *u.RoutTo != 1 || u.Progress != 19.0/24 {
		t.Fatalf("Route comparison lost partial progress: %+v", u)
	}
	advance(t, s, 5)
	if u.At != 1 || u.RegroupUntil != 54 {
		t.Fatalf("Retreat failed to take the earliest arrival: %+v", u)
	}
}

func TestRoutEqualArrivalKeepsDirection(t *testing.T) {
	m := testBoard()
	m.Cells[1], m.Cells[8] = routTown(""), routTown("blue")
	m.Cells[0].Road, m.Cells[1].Road = true, true
	s := New(m)
	u := &s.Units[0]
	u.Disruption = 100
	s.startRegroup()
	s.routeBrokenUnits()
	advance(t, s, 7)
	// 第八分钟原目标还需十六分钟，新控制的城走公路也需十六分钟。
	s.Cells[1].Owner = "blue"
	advance(t, s, 1)
	if u.RoutTo == nil || *u.RoutTo != 8 || u.Progress != 8.0/24 {
		t.Fatalf("Equal-cost target reset a march in progress: %+v", u)
	}
	advance(t, s, 16)
	if u.At != 8 || u.RegroupUntil != 54 {
		t.Fatal("Retreat missed its original arrival")
	}
}

func TestRoutTownAndRoad(t *testing.T) {
	m := testBoard()
	m.Cells[2], m.Cells[24] = routTown("blue"), routTown("blue")
	m.Cells[1].Terrain = "hill"
	for _, at := range []int{0, 8, 16, 24} {
		m.Cells[at].Road = true
	}
	s := New(m)
	u := &s.Units[0]
	u.HP, u.Disruption = 45, 100
	s.startRegroup()
	s.routeBrokenUnits()
	if !slices.Equal(u.Path, []int{8, 16, 24}) || *u.RoutTo != 24 {
		t.Fatalf("Expected faster road route: %+v", u)
	}
	advance(t, s, 16)
	if u.At != 8 || !u.Routed || u.RegroupUntil != 0 {
		t.Fatal("Retreat did not respect road time")
	}
	s.Cells[24].Owner = "red"
	advance(t, s, 1)
	if u.RoutTo == nil || *u.RoutTo != 2 || u.At != 8 {
		t.Fatalf("Lost target did not trigger a new march: %+v", u)
	}
	advance(t, s, 1)
	s.Units[1].At = 2
	advance(t, s, 1)
	if !u.Routed || u.RoutTo != nil || len(u.Path) != 0 || u.Progress != 0 || u.At != 8 {
		t.Fatal("Blocked army kept a stale retreat path")
	}
	s.Units[1].At = 47
	s.Cells[2].Owner = "blue"
	advance(t, s, 1)
	if u.RoutTo == nil || *u.RoutTo != 2 {
		t.Fatal("Failed to resume after town reopened")
	}
}

func TestRoutNoTown(t *testing.T) {
	s := New(testBoard())
	s.Units[0].HP, s.Units[0].Disruption = 4, 100
	s.startRegroup()
	s.routeBrokenUnits()
	advance(t, s, 15)
	if u := s.Units[0]; u.At != 0 || u.HP != 1 || !u.Routed || u.RoutTo != nil || u.RegroupUntil != 0 {
		t.Fatalf("Trapped formation recovered without a city: %+v", u)
	}
	advance(t, s, 5)
	if s.Winner != "red" {
		t.Fatal("Trapped remnant prevented elimination indefinitely")
	}
}

func TestRoutControlAndSave(t *testing.T) {
	m := testBoard()
	m.Cells[0] = routTown("blue")
	m.Units[0].At = 3
	m.Units[0].Kind = "artillery"
	s := New(m)
	sendArmyOrder(t, s, "blue", ArmyOrder{Action: "defend", ArmyID: 1, UnitIDs: []string{"b"}, Line: []int{3}})
	sendArmyOrder(t, s, "blue", ArmyOrder{Action: "queue-attack", ArmyID: 1, Line: []int{4}})
	activate(t, s, "auto-barrage", 1)
	issue(t, s, 0, 6)
	activate(t, s, "waypoint", 7)
	u := &s.Units[0]
	u.Disruption = 100
	s.startRegroup()
	s.routeBrokenUnits()
	if u.AutoBarrage || len(u.Waypoints) > 0 || u.RoutTo == nil || *u.RoutTo != 0 || !slices.Equal(u.Path, []int{2, 1, 0}) {
		t.Fatalf("Prior orders changed rout to zero: %+v", u)
	}
	for _, action := range []string{"barrage", "withdraw", "waypoint", "cancel", "auto-barrage", "appoint"} {
		rejectArmyMutation(t, s, "Unit routed", func() error { return s.Tactic("blue", "b", action, 1) })
	}
	rejectArmyMutation(t, s, "Unit routed", func() error { return s.Order("blue", "b", -1) })
	rejectArmyMutation(t, s, "Unit routed", func() error { return s.Appoint("blue", "b", 1) })
	for _, action := range []string{"pause", "resume"} {
		sendArmyOrder(t, s, "blue", ArmyOrder{Action: action, ArmyID: 1})
	}
	s.Step("blue")
	advance(t, s, 4)
	if !u.Routed || !slices.Equal(u.Path, []int{2, 1, 0}) || u.Progress != 5.0/30 || len(s.Armies[0].Targets) > 0 || len(s.Armies[0].Queue) != 1 {
		t.Fatal("Army or AI interrupted routed unit")
	}
	data, err := json.Marshal(s)
	if err != nil {
		t.Fatal(err)
	}
	for _, mutate := range []func(*Unit){
		func(u *Unit) { u.Routed = false },
		func(u *Unit) { u.Disruption = 98 },
		func(u *Unit) { u.RegroupUntil = 10 },
		func(u *Unit) { u.AutoBarrage = true },
		func(u *Unit) { u.RoutTo = nil },
		func(u *Unit) { *u.RoutTo = 1 },
		func(u *Unit) { *u.RoutTo = -1 },
		func(u *Unit) { u.Waypoints = []int{2} },
	} {
		var copy State
		if err := json.Unmarshal(data, &copy); err != nil {
			t.Fatal(err)
		}
		if err := ValidateState(&copy); err != nil {
			t.Fatal(err)
		}
		mutate(&copy.Units[0])
		if ValidateState(&copy) == nil {
			t.Fatalf("Invalid retreat accepted: %+v", copy.Units[0])
		}
	}
}

func TestRoutHiddenEnemy(t *testing.T) {
	m := testBoard()
	m.Cells[6] = routTown("blue")
	m.Units[1].At = 4
	a := New(m)
	m.Units[1].At = 47
	b := New(m)
	for _, s := range []*State{a, b} {
		s.Units[0].Disruption = 100
		s.startRegroup()
		s.routeBrokenUnits()
		advance(t, s, 24)
	}
	if !reflect.DeepEqual(a.ViewFor("blue"), b.ViewFor("blue")) || !slices.Contains(a.Units[0].Path, 4) {
		t.Fatal("Hidden garrison influenced rout")
	}
	advance(t, a, 24)
	if !a.Vision("blue")[4] || slices.Contains(a.Units[0].Path, 4) {
		t.Fatal("Visible garrison did not trigger a detour")
	}
}

func TestRoutCrossingDoesNotCapture(t *testing.T) {
	m := testBoard()
	m.Cells[1] = Cell{Terrain: "bridge", Objective: true, Owner: "red"}
	m.Cells[2] = routTown("blue")
	m.Cells[8].Terrain = "river"
	s := New(m)
	u := &s.Units[0]
	u.Disruption = 100
	s.startRegroup()
	s.routeBrokenUnits()
	advance(t, s, 24)
	if u.At != 1 || !u.Routed || s.Cells[1].Owner != "red" || s.HoldSide != "" {
		t.Fatal("Routed column failed to cross without capturing the bridge")
	}
	advance(t, s, 24)
	if u.At != 2 || u.Routed || u.RegroupUntil != 78 {
		t.Fatal("Crossing failed to lead to the friendly town")
	}
}

// 双方都从东线北部撤至四格外的友方城镇，不因路过战区边界改变胜利分数。
func TestRoutEasternTheater(t *testing.T) {
	m := aiVictoryField()
	s := New(m)
	for _, i := range []int{4, 34} {
		s.Units[i].Disruption, s.Units[i].HP = 100, 43
	}
	s.startRegroup()
	s.routeBrokenUnits()
	advance(t, s, 95)
	for i, at := range map[int]int{4: 10*m.Width + 40, 34: 10*m.Width + 55} {
		u := s.Units[i]
		if !u.Routed || u.RoutTo == nil || *u.RoutTo != at || u.At == at || u.RegroupUntil != 0 {
			t.Fatalf("Invalid eastern withdrawal: %+v", u)
		}
	}
	advance(t, s, 1)
	for _, i := range []int{4, 34} {
		u := s.Units[i]
		if u.Routed || u.RegroupUntil != 126 || u.HP != 43 || u.Disruption != 100 || !s.ownsMusterTown(u.Side, u.At) {
			t.Fatalf("Invalid eastern regrouping: %+v", u)
		}
	}
	advance(t, s, 30)
	for _, i := range []int{4, 34} {
		u := s.Units[i]
		if u.Disruption != 40 || u.HP != 43 || s.VictoryPoints(u.Side) != 50 || s.HoldMinutes != 0 || s.Winner != "" {
			t.Fatalf("Invalid post-rout strength or score: %+v", u)
		}
		before := s.Funds[u.Side]
		if err := s.Tactic(u.Side, u.ID, "reinforce", 57); err != nil {
			t.Fatal(err)
		}
		if s.Funds[u.Side] != before-57 || s.Units[i].HP != 100 || s.Units[i].Disruption != 40 {
			t.Fatal("Reinforcements changed organization or spent incorrect funds")
		}
	}
}
