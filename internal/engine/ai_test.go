package engine

import (
	"reflect"
	"testing"
)

func TestAIStaffAndRecruitment(t *testing.T) {
	s := New(aiLargeField())
	s.plan("red", nil)
	if len(s.Musters) != 2 || s.Musters[0].At == s.Musters[1].At {
		t.Fatalf("Expected two separate training towns: %+v", s.Musters)
	}
	var assigned [4]int
	for _, u := range s.Units {
		if u.General == 0 {
			continue
		}
		if u.Side != "red" || u.General == 1 && u.Kind != "artillery" || u.General == 2 && u.Kind != "infantry" {
			t.Fatalf("Unexpected appointment: %+v", u)
		}
		assigned[u.General]++
	}
	if assigned != [4]int{0, 1, 1, 1} {
		t.Fatalf("Wrong general counts: %v", assigned)
	}
	for _, order := range aiOrders(s.ViewFor("red"), "red") {
		if order.action == "appoint" || order.action == "recruit" {
			t.Fatalf("Duplicated staff command: %+v", order)
		}
	}
	for range musterDuration {
		s.Step("red")
	}
	if s.musterStrength("red") != 29 || s.musterStrength("blue") != 27 {
		t.Fatal("Two red reinforcements should have arrived")
	}
	for _, order := range aiOrders(s.ViewFor("red"), "red") {
		if order.action == "recruit" && (order.at == s.Musters[0].At || order.at == s.Musters[1].At) {
			t.Fatal("AI attempted to reuse a cooling town")
		}
	}
}

func TestAIStaffSkipsCombat(t *testing.T) {
	m := testBoard()
	m.Units[1].At = 1
	s := New(m)
	s.plan("blue", nil)
	if s.Units[0].General != 0 {
		t.Fatal("Appointed a general during combat")
	}
}

func TestAIHiddenRouteAndTargets(t *testing.T) {
	// 两局仅改变视野外敌军的位置，第一局恰好挡在最短路径上。
	run := func(at int, targets []int) Unit {
		m := testBoard()
		m.Cells[27].Objective = false
		m.Cells[7].Objective = true
		m.Units[1].At = at
		s := New(m)
		if s.Vision("blue")[at] {
			t.Fatal("Fixture enemy must be hidden")
		}
		s.plan("blue", targets)
		return s.Units[0]
	}
	a, b := run(4, []int{1, -1}), run(47, nil)
	if !reflect.DeepEqual(a, b) || !reflect.DeepEqual(a.Path, []int{1, 2, 3, 4, 5, 6, 7}) {
		t.Fatalf("Hidden blocker changed AI route: %v versus %v", a.Path, b.Path)
	}
}

func TestAISharedObservation(t *testing.T) {
	m := testBoard()
	m.Units[0].Kind, m.Units[1].At = "artillery", 4
	m.Units = append(m.Units, Unit{ID: "spotter", Name: "侦察队", At: 1, Side: "blue", Kind: "cavalry", HP: 100, Supply: 100, Morale: 100})
	s := New(m)
	s.UpdateIntel()
	s.plan("blue", nil)
	if gun := s.Units[0]; gun.Stance != "barrage" || gun.Aim != 4 || gun.Supply != 75 {
		t.Fatalf("Expected barrage with allied observation: %+v", gun)
	}
	s = New(m)
	s.UpdateIntel()
	s.Units[2].At = 40
	s.UpdateIntel()
	if v := s.ViewFor("blue"); len(v.Contacts) != 1 || v.Visible[4] {
		t.Fatal("Fixture must contain one stale contact")
	}
	s.plan("blue", nil)
	if s.Units[0].Stance == "barrage" {
		t.Fatal("Fired on a stale contact")
	}
	m.Units[2].At = 3
	s = New(m)
	s.plan("blue", nil)
	if s.Units[0].Stance == "barrage" {
		t.Fatal("Barrage would hit an adjacent friendly unit")
	}
}

func TestAIStaleContactGuidesReinforcement(t *testing.T) {
	m := testBoard()
	m.Units[0].At = 8
	for _, at := range []int{0, 7} {
		m.Cells[at] = Cell{Terrain: "town", Objective: true, Owner: "blue"}
	}
	for _, tc := range []struct{ minute, want int }{{30, 7}, {60, 0}} {
		s := New(m)
		s.Minute = tc.minute
		// 留在城镇哨戒圈外，避免旧军标被当前视野直接清除。
		s.Intel["blue"].Seen["r"] = Contact{At: 5, Kind: "infantry", Minute: 0}
		s.UpdateIntel()
		s.plan("blue", nil)
		path := s.Units[0].Path
		if len(path) == 0 || path[len(path)-1] != tc.want {
			t.Fatalf("Minute %d: expected reinforcement at %d, got %v", tc.minute, tc.want, path)
		}
	}
}

func TestAIDefenseSupplyAndWithdrawal(t *testing.T) {
	m := testBoard()
	m.Units[0].At = 27
	s := New(m)
	s.plan("blue", nil)
	if s.Units[0].Stance != "dig" || s.Units[0].Until != 30 {
		t.Fatal("Infantry did not entrench on the decisive objective")
	}
	m.Cells[27].Objective = false
	m.Cells[0] = Cell{Terrain: "town", Objective: true, Owner: "blue"}
	m.Cells[7] = Cell{Terrain: "town", Objective: true, Owner: "red"}
	s = New(m)
	s.Units[0].Supply, s.Units[0].CutOff = 15, true
	s.plan("blue", nil)
	path := s.Units[0].Path
	if len(path) == 0 || s.distance(path[len(path)-1], 0) > 1 {
		t.Fatalf("Expected a route back to supply: %v", path)
	}
	s = New(m)
	if err := s.Order("blue", "b", 7); err != nil {
		t.Fatal(err)
	}
	s.Units[0].Supply, s.Units[0].CutOff = 10, false
	s.plan("blue", nil)
	if len(s.Units[0].Path) != 0 {
		t.Fatal("Exhausted unit failed to stop for resupply")
	}
	m.Units[1].At = 28
	s = New(m)
	s.Units[0].HP = 35
	s.plan("blue", nil)
	if u := s.Units[0]; u.Stance != "withdraw" || len(u.Path) != 1 || s.distance(u.Path[0], 28) != 2 {
		t.Fatalf("Damaged unit failed to break contact: %+v", u)
	}
}

func TestAIMarneOpening(t *testing.T) {
	for _, side := range []string{"red", "blue"} {
		s := New(DefaultScenario())
		s.plan(side, nil)
		rush, scout, support, guard := false, false, false, false
		for _, u := range s.Units {
			if u.Side != side {
				if len(u.Path) > 0 || u.Stance != "" {
					t.Fatal("Opponent received AI orders")
				}
				continue
			}
			scout = scout || u.Stance == "scout" && u.Supply == 85
			if len(u.Path) == 0 {
				continue
			}
			at := u.Path[len(u.Path)-1]
			c := s.Cells[at]
			rush = rush || u.Kind == "cavalry" && c.Terrain == "bridge" && c.Objective
			support = support || u.Kind == "infantry" && s.distance(at, 7*s.Width+10) == 1
			guard = guard || u.Kind == "infantry" && c.Objective && c.Owner == side
		}
		if !rush || !scout || !support || !guard {
			t.Errorf("%s opening: rush=%t scout=%t support=%t guard=%t", side, rush, scout, support, guard)
		}
	}
}

// 马恩河固定剧本的开局对照。骑兵先在己岸观察，炮兵前移，步兵与第二支骑兵跟进。
func TestAIBridgeResponse(t *testing.T) {
	const bridge = 157
	for _, tc := range []struct {
		name, player, computer, cavalry, winner string
		opening                                 map[string]int
	}{
		{"unsupported", "blue", "red", "b5", "red", map[string]int{"b5": bridge}},
		{"south", "blue", "red", "b5", "blue", map[string]int{
			"b1": 172, "b2": bridge, "b3": bridge, "b4": bridge, "b5": 179, "b6": 221,
		}},
		{"north", "red", "blue", "r4", "red", map[string]int{
			"r1": 172, "r2": bridge, "r3": bridge, "r4": 136, "r5": bridge, "r6": 94,
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s := New(DefaultScenario())
			disableAutoBarrages(t, s)
			// 炮火减弱后，原来南岸第 50 分钟、北岸第 60 分钟的反攻窗口仍在交战。
			// 两岸都调入预备队并任命炮、骑、步指挥官，再等桥头火力解除。
			if tc.name != "unsupported" {
				towns, leaders := []int{111, 100}, []string{"r6", "r4", "r2"}
				if tc.player == "blue" {
					towns, leaders = []int{172, 202}, []string{"b6", "b5", "b2"}
				}
				for _, town := range towns {
					if err := s.Recruit(tc.player, town); err != nil {
						t.Fatal(err)
					}
				}
				for i, id := range leaders {
					if err := s.Appoint(tc.player, id, i+1); err != nil {
						t.Fatal(err)
					}
				}
			}
			for _, u := range s.Units {
				if at, ok := tc.opening[u.ID]; ok {
					if err := s.Order(tc.player, u.ID, at); err != nil {
						t.Fatal(err)
					}
				}
			}
			for s.Winner == "" && s.Minute < 720 {
				s.Step(tc.computer)
				if (tc.name == "south" && s.Minute == 50) || (tc.name == "north" && s.Minute == 60) {
					if err := s.Order(tc.player, tc.cavalry, bridge); err == nil || err.Error() != "Use withdrawal" {
						t.Fatalf("Expected cavalry to still be engaged: %v", err)
					}
				}
				if s.Minute == 75 && tc.opening[tc.cavalry] != bridge {
					if err := s.Order(tc.player, tc.cavalry, bridge); err != nil {
						t.Fatal(err)
					}
				}
				if err := ValidateState(s); err != nil {
					t.Fatalf("Invalid state at minute %d: %v", s.Minute, err)
				}
			}
			t.Logf("Winner %s at minute %d, bridge owner %s, hold %s for %d minutes", s.Winner, s.Minute, s.Cells[bridge].Owner, s.HoldSide, s.HoldMinutes)
			if s.Winner != tc.winner {
				t.Fatalf("Expected %s to win", tc.winner)
			}
		})
	}
}
