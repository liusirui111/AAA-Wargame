package engine

import (
	"slices"
	"testing"
)

// 骑兵离开林地后被远处的火炮瞄准，自身没有射击目标，仍能按原令行军。
func TestPassageIncomingFire(t *testing.T) {
	m := passageField(0, 2)
	m.Cells[47].Objective, m.Cells[47].Owner = true, "red"
	m.Cells[2].Terrain, m.Cells[18].Terrain = "forest", "hill"
	m.Units[2].Kind = "cavalry"
	m.Units[1].Kind, m.Units[1].At = "artillery", 18
	if err := Validate(m); err != nil {
		t.Fatal(err)
	}
	s := New(m)
	disableAutoBarrages(t, s)
	issue(t, s, 0, 1)
	activate(t, s, "waypoint", 0)
	issue(t, s, 2, 8)
	advance(t, s, 14)
	targets := s.contacts()
	if s.Units[2].At != 1 || !s.Units[2].Fighting || targets[2] >= 0 || targets[1] != 2 {
		t.Fatalf("Expected incoming fire only: targets=%v, front=%+v", targets, s.Units[2])
	}
	advance(t, s, 1)
	if u := s.Units[2]; u.Progress <= 0 || u.HP == 100 || !slices.Equal(u.Path, []int{8}) {
		t.Fatalf("Front did not move under fire: %+v", u)
	}
	if u := s.Units[0]; !slices.Equal(u.Path, []int{1}) || !slices.Equal(u.Waypoints, []int{0}) || u.Progress != 15.0/24 {
		t.Fatalf("Lost rear march at minute %d: path=%v queue=%v progress=%v, front progress=%v", s.Minute, u.Path, u.Waypoints, u.Progress, s.Units[2].Progress)
	}
	advance(t, s, 13)
	if s.Units[2].At != 8 || s.Units[0].At != 0 {
		t.Fatal("Unexpected overlap or delayed departure")
	}
	advance(t, s, 1)
	if u := s.Units[0]; u.At != 1 || !slices.Equal(u.Path, []int{0}) {
		t.Fatalf("Failed to resume rear march: %+v", u)
	}
	advance(t, s, 24)
	if u := s.Units[0]; u.At != 0 || len(u.Path)+len(u.Waypoints) != 0 || u.Routed {
		t.Fatalf("Did not reach queued destination: %+v", u)
	}
}

// 两队交换位置，绕行的一方也必须继续执行原来追加的目的地。
func TestPassageYieldKeepsWaypoints(t *testing.T) {
	m := passageField(8, 10)
	m.Cells[46].Objective, m.Cells[46].Owner = true, "red"
	s := New(m)
	issue(t, s, 0, 2)
	activate(t, s, "waypoint", 3)
	issue(t, s, 2, 1)
	if err := s.Tactic("blue", "guardA", "waypoint", 0); err != nil {
		t.Fatal(err)
	}
	advance(t, s, 25)
	if !slices.Equal(s.Units[0].Waypoints, []int{3}) || !slices.Equal(s.Units[2].Waypoints, []int{0}) || len(s.Units[0].Path)+len(s.Units[2].Path) != 3 {
		t.Fatal("Detour lost queued destinations")
	}
	advance(t, s, 95)
	for i, at := range map[int]int{0: 3, 2: 0} {
		if u := s.Units[i]; u.At != at || len(u.Path)+len(u.Waypoints) != 0 {
			t.Fatalf("Queued destination not reached: %+v", u)
		}
	}
}

// 互换目的地的两队中，只有一队被远处火炮瞄准，两队都没有能还击的目标。
func TestPassageYieldUnderFire(t *testing.T) {
	m := passageField(8, 10)
	m.Cells[46].Objective, m.Cells[46].Owner = true, "red"
	m.Cells[10].Terrain, m.Cells[4].Terrain = "forest", "hill"
	m.Units[1].At, m.Units[1].Kind = 4, "artillery"
	if err := Validate(m); err != nil {
		t.Fatal(err)
	}
	s := New(m)
	disableAutoBarrages(t, s)
	issue(t, s, 0, 2)
	issue(t, s, 2, 1)
	advance(t, s, 24)
	targets := s.contacts()
	if s.Units[0].At != 1 || s.Units[2].At != 2 || !s.Units[2].Fighting || targets[1] != 2 || targets[0] >= 0 || targets[2] >= 0 {
		t.Fatalf("Expected incoming fire on one of two columns: %v", targets)
	}
	advance(t, s, 1)
	a, b := s.Units[0], s.Units[2]
	if !(slices.Equal(a.Path, []int{9, 2}) && slices.Equal(b.Path, []int{1}) || slices.Equal(a.Path, []int{2}) && slices.Equal(b.Path, []int{9, 1})) {
		t.Fatalf("Missing detour under incoming fire: %v %v", a.Path, b.Path)
	}
}
