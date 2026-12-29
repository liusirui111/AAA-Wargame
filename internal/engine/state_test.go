package engine

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"
)

func TestMajorityNeedsFullTwoHours(t *testing.T) {
	m := testBoard()
	m.Cells[27].Objective = false
	for i, owner := range []string{"", "blue", "blue", "red", "red"} {
		m.Cells[i+1] = Cell{Terrain: "town", Objective: true, Owner: owner}
	}
	s := New(m)
	issue(t, s, 0, 1)
	advance(t, s, 24)
	if s.HoldSide != "blue" || s.HoldMinutes != 0 || s.Cells[1].Owner != "blue" {
		t.Fatalf("Capture must start at zero full minutes: %+v", s)
	}
	issue(t, s, 0, 8)
	advance(t, s, 119)
	if s.Winner != "" || s.HoldMinutes != 119 || s.Cells[1].Owner != "blue" || s.Units[0].At != 8 {
		t.Fatal("Leaving an objective must retain ownership without an early victory")
	}
	advance(t, s, 1)
	if s.Winner != "blue" || s.HoldMinutes != 120 || s.Minute != 144 {
		t.Fatal("Expected victory 120 minutes after capture")
	}
	before, err := json.Marshal(s)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.Order("blue", "b", -1); err == nil {
		t.Fatal("Order accepted after victory")
	}
	s.Step("red")
	after, err := json.Marshal(s)
	if err != nil || string(before) != string(after) {
		t.Fatal("Game changed after victory")
	}
}

func TestNoMajorityAndBrokenHold(t *testing.T) {
	m := testBoard()
	m.Cells[27].Objective = false
	for i, owner := range map[int]string{1: "blue", 46: "blue", 5: "red", 6: ""} {
		m.Cells[i] = Cell{Terrain: "plain", Objective: true, Owner: owner}
	}
	s := New(m)
	advance(t, s, 150)
	if s.HoldSide != "" || s.HoldMinutes != 0 || s.Winner != "" {
		t.Fatal("Two out of four including a neutral objective is not a majority")
	}
	m.Cells[6].Objective = false
	s = New(m)
	advance(t, s, 95)
	issue(t, s, 1, 46)
	advance(t, s, 23)
	if s.HoldSide != "blue" || s.HoldMinutes != 118 {
		t.Fatal("Expected continuous control from deployment")
	}
	advance(t, s, 1)
	if s.HoldSide != "red" || s.HoldMinutes != 0 || s.Winner != "" {
		t.Fatal("New leader inherited the old counter")
	}
	advance(t, s, 120)
	if s.Winner != "red" || s.Minute != 239 {
		t.Fatal("Expected a new full hold after control changed")
	}
}

func TestSimultaneousFireAndElimination(t *testing.T) {
	for _, tc := range []struct {
		blue, red int
		winner    string
		alive     int
	}{{1, 1, "draw", 0}, {100, 1, "blue", 1}, {1, 100, "red", 1}} {
		t.Run(tc.winner, func(t *testing.T) {
			m := testBoard()
			m.Units[1].At = 1
			m.Cells[27].Owner = "blue"
			m.Cells[28] = Cell{Terrain: "plain", Objective: true, Owner: "red"}
			m.Units[0].HP, m.Units[1].HP = tc.blue, tc.red
			s := New(m)
			if err := s.Order("blue", "b", 8); err == nil || err.Error() != "Use withdrawal" {
				t.Fatal("Ordinary march accepted during contact")
			}
			advance(t, s, 4)
			if !s.Units[0].Fighting || !s.Units[1].Fighting || s.Units[0].Progress != 0 ||
				s.Units[0].HP != tc.blue || s.Units[1].HP != tc.red {
				t.Fatal("Units must halt in contact and wait for the fifth minute")
			}
			advance(t, s, 1)
			if s.Winner != tc.winner || len(s.Units) != tc.alive {
				t.Fatalf("Unexpected outcome: %s, %d survivors", s.Winner, len(s.Units))
			}
			if tc.alive == 1 {
				u := s.Units[0]
				if u.HP >= 100 || u.Morale >= 100 || u.Supply != 97 || u.Fighting {
					t.Fatalf("Last simultaneous volley not reflected: %+v", u)
				}
			}
			if !strings.Contains(s.Events[len(s.Events)-1].Text, map[bool]string{true: "平局", false: "全歼"}[tc.winner == "draw"]) {
				t.Fatal("Missing final battle report")
			}
		})
	}
}

func TestArtilleryRangeAndAdvanceUnderFire(t *testing.T) {
	m := testBoard()
	m.Cells[27].Owner = "blue"
	m.Cells[28] = Cell{Terrain: "plain", Objective: true, Owner: "red"}
	m.Units[0].Kind = "artillery"
	m.Units = append(m.Units, Unit{ID: "observer", Name: "观察哨", Side: "blue", Kind: "cavalry", At: 9, HP: 100, Morale: 100, Supply: 100})
	m.Units[1].At = 4
	s := New(m)
	disableAutoBarrages(t, s)
	advance(t, s, 5)
	if s.Units[1].HP != 100 || s.Units[1].Fighting {
		t.Fatal("Out of artillery range")
	}
	m.Units[1].At = 3
	m.Cells[1].Terrain = "river"
	s = New(m)
	disableAutoBarrages(t, s)
	issue(t, s, 1, 2)
	advance(t, s, 5)
	if u := s.Units[1]; u.HP != 85 || u.Fighting || u.Morale != 92 || u.Supply != 100 || u.Progress == 0 {
		t.Fatalf("Unexpected bombardment result: %+v", u)
	}
	if u := s.Units[0]; u.HP != 100 || u.Supply != 97 {
		t.Fatal("Infantry returned fire at artillery range")
	}
	advance(t, s, 19)
	if s.Units[1].At != 2 {
		t.Fatal("Ranged fire alone should not prevent a march")
	}
}

func TestContactAndResumingOrder(t *testing.T) {
	m := testBoard()
	m.Units = append(m.Units, Unit{ID: "r2", Name: "先锋", Kind: "cavalry", Side: "red", At: 2, HP: 1})
	s := New(m)
	issue(t, s, 0, 2)
	advance(t, s, 24)
	if s.Units[0].At != 1 || !s.Units[0].Fighting || len(s.Units[0].Path) != 1 {
		t.Fatal("Expected contact without stacking")
	}
	advance(t, s, 1)
	if len(s.Units) != 2 || s.Units[0].Fighting || s.Winner != "" {
		t.Fatal("Destroying the vanguard should release the march")
	}
	advance(t, s, 24)
	if s.Units[0].At != 2 {
		t.Fatal("March did not resume")
	}
}

func TestFirepowerAndRecovery(t *testing.T) {
	s := New(testBoard())
	u, v := &s.Units[0], &s.Units[1]
	for terrain, want := range map[string]int{"plain": 12, "hill": 9, "forest": 9, "town": 8, "trench": 6} {
		s.Cells[v.At].Terrain = terrain
		if got := s.damage(u, v); got != want {
			t.Fatalf("Damage on %s: want %d, got %d", terrain, want, got)
		}
	}
	s.Cells[v.At].Terrain = "plain"
	u.Morale, u.Supply = 0, 0
	if got := s.damage(u, v); got != 3 {
		t.Fatalf("Expected morale and supply penalty, got %d", got)
	}
	s.Cells[0].Objective, s.Cells[0].Owner = true, "blue"
	s.Cells[27].Owner = "red"
	v.Morale, v.Supply = 0, 0
	advance(t, s, 5)
	if u.Morale != 4 || u.Supply != 4 || v.Morale != 2 || v.Supply != 2 {
		t.Fatal("Incorrect recovery at rest")
	}
}

func TestSoloAndJSONContinuation(t *testing.T) {
	for _, side := range []string{"blue", "red"} {
		t.Run(side, func(t *testing.T) {
			m := DefaultScenario()
			s := New(m)
			s.Step(side)
			var marching int
			for _, u := range s.Units {
				if len(u.Path) > 0 {
					if u.Side != side {
						t.Fatal("AI issued an order to the human side")
					}
					marching++
				}
			}
			if marching == 0 {
				t.Fatal("AI did not move")
			}
			// 首批新兵在第45分钟生成随机编号，部署后存档可逐字段核对重放。
			for range 46 {
				s.Step(side)
			}
			data, err := json.Marshal(s)
			if err != nil {
				t.Fatal(err)
			}
			var saved State
			if err := json.Unmarshal(data, &saved); err != nil {
				t.Fatal(err)
			}
			for s.Minute < 720 && s.Winner == "" {
				s.Step(side)
				saved.Step(side)
				if err := ValidateState(&saved); err != nil {
					t.Fatalf("Invalid saved state at minute %d: %v", s.Minute, err)
				}
				if !reflect.DeepEqual(*s, saved) {
					t.Fatalf("Simulation diverged after JSON round trip at minute %d", s.Minute)
				}
			}
			t.Logf("AI side %s, winner %s at minute %d, survivors %d", side, s.Winner, s.Minute, len(s.Units))
			if s.Winner != side {
				t.Fatal("AI failed against idle opposition")
			}
			if !reflect.DeepEqual(m, DefaultScenario()) {
				t.Fatal("Simulation changed the original scenario")
			}
		})
	}
}

func TestContestedMarneBridge(t *testing.T) {
	s := New(DefaultScenario())
	bridge := 7*s.Width + 10
	if err := s.Order("blue", "b5", bridge); err != nil {
		t.Fatal(err)
	}
	for s.Winner == "" && s.Minute < 720 {
		s.Step("red")
		if err := ValidateState(s); err != nil {
			t.Fatalf("Invalid state at minute %d: %v", s.Minute, err)
		}
		// 骑兵连续走三格道路，第二十七分钟才抵达桥头。
		if s.Minute == 26 && s.Cells[bridge].Owner != "" {
			t.Fatal("Bridge occupied before three road moves")
		}
		if s.Minute == 27 {
			if s.Cells[bridge].Owner == "" || s.HoldSide != s.Cells[bridge].Owner || s.HoldMinutes != 0 {
				t.Fatal("Cavalry failed to take the bridge in three road moves")
			}
		}
	}
	if s.Winner == "" || s.Events[len(s.Events)-1].Minute != s.Minute {
		t.Fatal("Missing result or terminal event in contested campaign")
	}
	t.Logf("Contested bridge, winner %s at minute %d, survivors %d", s.Winner, s.Minute, len(s.Units))
}

func TestOpposingUnitsCompeteForOneCell(t *testing.T) {
	m := testBoard()
	m.Cells[27].Owner = "blue"
	m.Cells[28] = Cell{Terrain: "plain", Objective: true, Owner: "red"}
	m.Units[1].At = 2
	s := New(m)
	issue(t, s, 0, 1)
	issue(t, s, 1, 1)
	advance(t, s, 24)
	if (s.Units[0].At == 1) == (s.Units[1].At == 1) || s.Units[0].Progress+s.Units[1].Progress != 0 || !s.Units[0].Fighting || !s.Units[1].Fighting {
		t.Fatal("Opposing units should halt in contact without stacking")
	}
	advance(t, s, 1)
	// 原例：蓝军先进入争夺格并消耗一点补给，首轮火力向下取整为十一。
	// 洗牌后按实际抵达者比较。
	first := s.occupancy()[1] - 1
	if s.Units[first].HP != 88 || s.Units[1-first].HP != 89 {
		t.Fatalf("Unexpected opening volley: %+v", s.Units)
	}
}

func TestArtillerySelectsOneTarget(t *testing.T) {
	m := testBoard()
	m.Cells[0].Terrain = "hill"
	m.Units[0].Kind = "artillery"
	m.Units[1].At = 2
	m.Units = append(m.Units, Unit{ID: "r2", Name: "前锋", Side: "red", Kind: "infantry", At: 9, HP: 90, Supply: 100, Morale: 100})
	s := New(m)
	disableAutoBarrages(t, s)
	advance(t, s, 5)
	if s.Units[2].HP != 75 || s.Units[1].HP != 100 {
		t.Fatal("Expected one shot at the weaker equidistant target")
	}
	m.Units[1].At = 1
	s = New(m)
	disableAutoBarrages(t, s)
	advance(t, s, 5)
	if s.Units[1].HP != 94 || s.Units[2].HP != 90 {
		t.Fatal("Artillery should prioritize an adjacent opponent at reduced power")
	}
}
