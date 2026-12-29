package engine

import (
	"encoding/json"
	"reflect"
	"slices"
	"testing"
)

func passageField(start int, guards ...int) Scenario {
	m := testBoard()
	m.Units[0].At = start
	m.Cells[start].Objective, m.Cells[start].Owner = true, "blue"
	for i, at := range guards {
		u := m.Units[0]
		u.ID, u.At = "guard"+string(rune('A'+i)), at
		m.Units = append(m.Units, u)
	}
	return m
}

func TestPassThroughDirections(t *testing.T) {
	// 从偶数行、奇数行分别检查六向，斜线跨行时列号交替变化。
	for _, tc := range [][3]int{
		{19, 18, 17}, {19, 20, 21}, {19, 10, 2}, {19, 11, 4}, {19, 26, 34}, {19, 27, 36},
		{27, 26, 25}, {27, 28, 29}, {27, 19, 10}, {27, 20, 12}, {27, 35, 42}, {27, 36, 44},
	} {
		s := New(passageField(tc[0], tc[1]))
		activate(t, s, "pass-through", tc[1])
		if !slices.Equal(s.Units[0].Path, tc[1:]) {
			t.Fatalf("Wrong direction for %v: %v", tc, s.Units[0].Path)
		}
	}
	s := New(passageField(2, 10, 19, 27, 36))
	activate(t, s, "pass-through", 10)
	if !slices.Equal(s.Units[0].Path, []int{10, 19, 27, 36, 44}) {
		t.Fatalf("Diagonal drift: %v", s.Units[0].Path)
	}
}

func TestPassThroughDirectMarch(t *testing.T) {
	m := passageField(0, 1, 2, 4)
	m.Cells[1].Terrain = "hill"
	m.Cells[2].Terrain = "forest"
	for _, at := range []int{0, 8, 9, 10, 3} {
		m.Cells[at].Road = true
	}
	s := New(m)
	issue(t, s, 0, 3)
	if slices.Contains(s.Units[0].Path, 1) {
		t.Fatal("Expected a faster road detour")
	}
	activate(t, s, "waypoint", 5)
	activate(t, s, "pass-through", 1)
	advance(t, s, 48)
	if u := s.Units[0]; u.At != 0 || !slices.Equal(u.Path, []int{1, 2, 3}) || len(u.Waypoints) != 0 || u.Progress != 48.0/108 {
		t.Fatalf("Indirect crossing or stale queue: %+v", u)
	}
	activate(t, s, "pass-through", 1)
	if err := s.Order("blue", "b", 1); err == nil || err.Error() != "Occupied by friendly unit" {
		t.Fatalf("Normal order accepted a guard: %v", err)
	}
	raw, err := json.Marshal(s)
	if err != nil {
		t.Fatal(err)
	}
	var restored State
	if err = json.Unmarshal(raw, &restored); err != nil {
		t.Fatal(err)
	}
	advance(t, &restored, 59)
	u := &restored.Units[0]
	if u.At != 0 || u.Progress != 107.0/108 || u.Supply != 100 {
		t.Fatalf("Wrong time before exit: %+v", u)
	}
	advance(t, &restored, 1)
	if u.At != 3 || u.Supply != 97 || u.Progress != 0 || len(u.Path) != 0 || restored.Units[2].At != 1 || restored.Units[3].At != 2 {
		t.Fatalf("Incorrect passage: %+v", restored.Units)
	}
}

func rejectPassage(t *testing.T, s *State, target int, want string) {
	t.Helper()
	before, _ := json.Marshal(s)
	err := s.Tactic("blue", "b", "pass-through", target)
	after, _ := json.Marshal(s)
	if err == nil || err.Error() != want || !slices.Equal(before, after) {
		t.Fatalf("Expected %q without mutation, got %v", want, err)
	}
}

func TestPassThroughRejection(t *testing.T) {
	s := New(passageField(0, 1, 2))
	issue(t, s, 0, 8)
	activate(t, s, "waypoint", 16)
	advance(t, s, 5)
	for _, at := range []int{-1, 0, 2, 8, len(s.Cells)} {
		rejectPassage(t, s, at, "Select adjacent friendly unit")
	}
	s.Cells[3].Terrain = "river"
	rejectPassage(t, s, 1, "No passage exit")
	for _, pair := range [][2]int{{6, 7}, {9, 8}, {10, 2}, {35, 43}} {
		rejectPassage(t, New(passageField(pair[0], pair[1])), pair[1], "No passage exit")
	}
	m := passageField(0, 1, 2)
	m.Units[1].At = 3
	rejectPassage(t, New(m), 1, "No passage exit")
	m.Units[1].At = 8
	s = New(m)
	rejectPassage(t, s, 8, "Select adjacent friendly unit")
	rejectPassage(t, s, 1, "Use withdrawal")
	s = New(passageField(0, 1))
	s.Units[0].RegroupUntil = 30
	rejectPassage(t, s, 1, "Unit regrouping")
	s.Units[0].RegroupUntil, s.Units[0].Routed = 0, true
	rejectPassage(t, s, 1, "Unit routed")
}

func TestPassThroughControl(t *testing.T) {
	for _, paused := range []bool{false, true} {
		s := New(passageField(0, 1))
		sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 1, Action: "defend", UnitIDs: []string{"b"}, Line: []int{0}})
		if paused {
			sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 1, Action: "pause"})
		}
		s.Cells[2].Terrain = "river"
		rejectPassage(t, s, 1, "No passage exit")
		s.Cells[2].Terrain = "bridge"
		activate(t, s, "pass-through", 1)
		advance(t, s, 5)
		a := s.armySlot("blue", 1)
		if a.Paused != paused || !slices.Equal(a.Manual, []string{"b"}) || len(a.Targets) != 0 || s.Units[0].Stance != "" || s.Units[0].Progress != 5.0/48 {
			t.Fatalf("Wrong manual control: %+v, %+v", a, s.Units[0])
		}
	}
}

func TestPassThroughFog(t *testing.T) {
	run := func(enemy int) *State {
		m := passageField(0, 1, 2)
		m.Units[1].At = enemy
		m.Cells[4].Terrain = "forest"
		s := New(m)
		if s.Vision("blue")[enemy] {
			t.Fatal("Expected a hidden enemy")
		}
		activate(t, s, "pass-through", 1)
		advance(t, s, 10)
		return s.ViewFor("blue")
	}
	if !reflect.DeepEqual(run(4), run(47)) {
		t.Fatal("Hidden enemy influenced passage")
	}
}
