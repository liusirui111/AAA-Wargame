package engine

import (
	"encoding/json"
	"reflect"
	"testing"
)

func armySaveFixture() *State {
	m := testBoard()
	for _, extra := range []struct {
		id string
		at int
	}{{"wing", 8}, {"reserve", 16}} {
		u := m.Units[0]
		u.ID, u.At = extra.id, extra.at
		m.Units = append(m.Units, u)
	}
	m.Cells[3].Terrain = "river"
	s := New(m)
	s.Armies = []Army{
		{ID: 8, Side: "blue", Members: []string{"b", "wing"}, General: 2, Mode: "attack",
			Front: []int{2, 3, 4}, Offensive: []int{5, 6}, Targets: map[string]int{"b": 5}, Manual: []string{"wing"}},
		{ID: 8, Side: "red", Members: []string{"r"}, General: 2, Mode: "defend",
			Front: []int{46}, Targets: map[string]int{"r": 46}},
	}
	s.Units[0].General, s.Units[1].General, s.Units[2].General = 2, 2, 2
	s.Units[3].General = 3
	return s
}

func TestArmySaveLineLimit(t *testing.T) {
	s := New(wideField(96, 64))
	line := make([]int, 96)
	for i := range line {
		line[i] = i
	}
	s.Armies = []Army{{ID: 1, Side: "blue", Members: []string{"b"}, Mode: "defend", Front: line}}
	if err := ValidateState(s); err != nil {
		t.Fatalf("Valid 96-cell line rejected: %v", err)
	}
	s.Armies[0].Front = append(line, 191)
	if ValidateState(s) == nil {
		t.Fatal("Accepted a continuous 97-cell line")
	}
}

func TestArmyViewIsolation(t *testing.T) {
	s := armySaveFixture()
	s.Units[1].At = 2
	s.Units[1].Path, s.Units[1].Progress = []int{1}, 0.5
	for _, winner := range []string{"", "blue"} {
		s.Winner = winner
		before := intelJSON(t, s)
		blue, red := s.ViewFor("blue"), s.ViewFor("red")
		if !reflect.DeepEqual(blue.Armies, s.Armies[:1]) || !reflect.DeepEqual(red.Armies, s.Armies[1:]) ||
			len(s.ViewFor("other").Armies) != 0 {
			t.Fatal("Army data crossed faction boundaries")
		}
		if len(blue.Units) != 4 {
			t.Fatal("Expected a visible enemy")
		}
		for _, u := range blue.Units {
			if u.Side == "red" && (u.General != 0 || len(u.Path) > 0 || u.Progress != 0) {
				t.Fatal("Enemy route or commander disclosed")
			}
		}
		a := &blue.Armies[0]
		a.General, a.Members[0], a.Manual[0] = 0, "other", "other"
		a.Front[0], a.Offensive[0], a.Targets["b"] = 40, 41, 42
		if intelJSON(t, s) != before {
			t.Fatal("Army projection aliases full state")
		}
		original := intelJSON(t, red)
		s.Armies[0].Offensive[0], s.Armies[0].Targets["b"] = 7, 7
		if intelJSON(t, s.ViewFor("red")) != original {
			t.Fatal("Opponent observed a private plan change")
		}
		s.Armies[0].Offensive[0], s.Armies[0].Targets["b"] = 5, 5
	}
}

func TestArmyViewHiddenOrders(t *testing.T) {
	s := New(testBoard())
	before := intelJSON(t, s.ViewFor("red"))
	for _, cmd := range []ArmyOrder{
		{ArmyID: 1, Action: "form", UnitIDs: []string{"b"}},
		{ArmyID: 1, Action: "appoint", General: 1},
		{ArmyID: 1, Action: "defend", Line: []int{8, 9}},
		{ArmyID: 1, Action: "attack", Line: []int{16, 17}},
		{ArmyID: 1, Action: "pause"},
	} {
		if err := s.CommandArmy("blue", cmd); err != nil {
			t.Fatal(err)
		}
		if intelJSON(t, s.ViewFor("red")) != before {
			t.Fatalf("Hidden %s order changed the enemy projection", cmd.Action)
		}
	}
}

func TestArmySaveRoundTrip(t *testing.T) {
	s := armySaveFixture()
	for _, order := range []ArmyOrder{
		{ArmyID: 8, Action: "pause"},
		{ArmyID: 8, Action: "resume"},
		{ArmyID: 8, Action: "clear"},
		{ArmyID: 8, Action: "attack", Line: []int{7}},
		{ArmyID: 8, Action: "defend", Line: []int{2, 3, 4}},
		{ArmyID: 8, Action: "disband"},
	} {
		raw := intelJSON(t, s)
		var restored State
		if err := json.Unmarshal([]byte(raw), &restored); err != nil {
			t.Fatal(err)
		}
		if err := ValidateState(&restored); err != nil {
			t.Fatalf("Invalid save before %s: %v", order.Action, err)
		}
		if intelJSON(t, &restored) != raw {
			t.Fatalf("Save changed before %s", order.Action)
		}
		s = &restored
		if err := s.CommandArmy("blue", order); err != nil {
			t.Fatalf("Order %s failed after restore: %v", order.Action, err)
		}
	}
	if err := ValidateState(s); err != nil || len(s.Armies) != 1 || s.Armies[0].Side != "red" {
		t.Fatalf("Invalid remaining army after disband: %v", err)
	}
}

func TestArmySaveLegacy(t *testing.T) {
	s := New(testBoard())
	s.Units[0].General, s.Units[1].General = 3, 3
	legacy := intelJSON(t, s)
	for _, value := range []string{"", `,"armies":null`, `,"armies":[]`} {
		var restored State
		if err := json.Unmarshal([]byte(legacy[:len(legacy)-1]+value+"}"), &restored); err != nil {
			t.Fatal(err)
		}
		if err := ValidateState(&restored); err != nil || intelJSON(t, &restored) != legacy {
			t.Fatalf("Rejected or changed a legacy save: %v", err)
		}
	}
	s.Armies = []Army{{
		ID: 1, Side: "blue", Mode: "idle", Members: []string{"b"}, General: 3,
		Front: []int{}, Offensive: []int{}, Targets: map[string]int{}, Manual: []string{},
	}}
	if err := ValidateState(s); err != nil {
		t.Fatalf("Empty plan collections rejected: %v", err)
	}
}

func TestArmySaveInvalid(t *testing.T) {
	for _, tc := range []struct {
		name string
		edit func(*Army)
	}{
		{"slot-zero", func(a *Army) { a.ID = 0 }},
		{"slot-overflow", func(a *Army) { a.ID = 9 }},
		{"side", func(a *Army) { a.Side = "neutral" }},
		{"empty-members", func(a *Army) { a.Members = nil }},
		{"missing-member", func(a *Army) { a.Members = append(a.Members, "dead") }},
		{"duplicate-member", func(a *Army) { a.Members = append(a.Members, "b") }},
		{"negative-general", func(a *Army) { a.General = -1 }},
		{"unknown-general", func(a *Army) { a.General = 4 }},
		{"mismatched-general", func(a *Army) { a.General = 1 }},
		{"unassigned-general", func(a *Army) { a.General = 0 }},
		{"unknown-mode", func(a *Army) { a.Mode = "march" }},
		{"idle-with-plan", func(a *Army) { a.Mode = "idle" }},
		{"defense-with-offensive", func(a *Army) { a.Mode = "defend" }},
		{"missing-front", func(a *Army) { a.Mode, a.Front, a.Offensive = "defend", nil, nil }},
		{"missing-offensive", func(a *Army) { a.Offensive = []int{} }},
		{"disconnected-front", func(a *Army) { a.Front = []int{0, 7} }},
		{"loop", func(a *Army) { a.Offensive = []int{5, 6, 5} }},
		{"negative", func(a *Army) { a.Front = []int{-1} }},
		{"outside", func(a *Army) { a.Offensive = []int{48} }},
		{"river-only", func(a *Army) { a.Front = []int{3} }},
		{"missing-target-member", func(a *Army) { a.Targets["reserve"] = 6 }},
		{"outside-target", func(a *Army) { a.Targets["b"] = 48 }},
		{"river-target", func(a *Army) { a.Targets["b"] = 3 }},
		{"manual-target", func(a *Army) { a.Targets["wing"] = 6 }},
		{"paused-target", func(a *Army) { a.Paused = true }},
		{"manual-nonmember", func(a *Army) { a.Manual = []string{"reserve"} }},
		{"duplicate-manual", func(a *Army) { a.Manual = []string{"wing", "wing"} }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s := armySaveFixture()
			tc.edit(&s.Armies[0])
			before := intelJSON(t, s)
			if s.validArmies() || ValidateState(s) == nil || intelJSON(t, s) != before {
				t.Fatal("Corrupt army was accepted or changed")
			}
		})
	}
}

func TestArmySaveUniqueAssignments(t *testing.T) {
	for _, tc := range []struct {
		name string
		edit func(*State)
	}{
		{"duplicate-slot", func(s *State) { s.Armies[2].ID = 8 }},
		{"two-armies", func(s *State) { s.Armies[2].General, s.Units[3].General = 2, 2 }},
		{"army-and-unit", func(s *State) { s.Armies = s.Armies[:2]; s.Units[3].General = 2 }},
		{"two-units", func(s *State) { s.Armies = nil }},
		{"enemy-member", func(s *State) {
			s.Armies[1].Side, s.Armies[1].ID, s.Armies[1].General, s.Units[1].General = "blue", 4, 1, 1
		}},
		{"shared-member", func(s *State) { s.Armies[2].Members = append(s.Armies[2].Members, "b") }},
		{"other-army-target", func(s *State) { s.Armies[1].Targets["b"] = 44 }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s := armySaveFixture()
			s.Armies = append(s.Armies, Army{ID: 1, Side: "blue", Mode: "idle", Members: []string{"reserve"}, General: 3})
			if err := ValidateState(s); err != nil {
				t.Fatal(err)
			}
			tc.edit(s)
			if ValidateState(s) == nil {
				t.Fatal("Invalid assignment accepted")
			}
		})
	}
}
