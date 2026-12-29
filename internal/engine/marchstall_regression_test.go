package engine

import (
	"reflect"
	"slices"
	"testing"
)

// 只用公开的开局剧本和指令，双方均有补给。两支步兵先被同一轮邻格炮击压制，再互换两个据点。
func TestPassageMutualRecovery(t *testing.T) {
	m := testBoard()
	m.Units[0].At = 8
	m.Units[1].At, m.Units[1].Kind = 41, "artillery"
	right := m.Units[0]
	right.ID, right.At = "b2", 10
	m.Units = append(m.Units, right)
	for _, at := range []int{1, 2} {
		m.Cells[at].Objective, m.Cells[at].Owner = true, "blue"
	}
	for _, at := range []int{41, 46} {
		m.Cells[at].Objective, m.Cells[at].Owner = true, "red"
	}
	if err := Validate(m); err != nil {
		t.Fatal(err)
	}
	s := New(m)
	issue(t, s, 0, 2)
	issue(t, s, 2, 1)
	if err := s.Tactic("red", "r", "barrage", 9); err != nil {
		t.Fatal(err)
	}
	advance(t, s, 24)
	a, b := s.Units[0], s.Units[2]
	if a.At != 1 || b.At != 2 || a.Disruption == 0 || b.Disruption == 0 || !slices.Equal(a.Path, []int{2}) || !slices.Equal(b.Path, []int{1}) {
		t.Fatal("Expected reciprocal occupied destinations after bombardment")
	}
	// 唯一的让行格为九号。两支步兵走完整段平原分别应付两格、三格的时间和补给。
	advance(t, s, 23)
	if s.Units[0].At != 1 || s.Units[2].At != 2 {
		t.Fatal("Early detour or swap")
	}
	advance(t, s, 1)
	if (s.Units[0].At == 9) == (s.Units[2].At == 9) {
		t.Fatal("Exactly one unit must yield after paying the terrain cost")
	}
	via := 0
	if s.Units[2].At == 9 {
		via = 2
	}
	advance(t, s, 24)
	if s.Units[2-via].Supply != 98 || len(s.Units[2-via].Path) != 0 {
		t.Fatal("First arrival missed the paid step")
	}
	advance(t, s, 24)
	a, b = s.Units[0], s.Units[2]
	if a.At != 2 || b.At != 1 || len(a.Path)+len(b.Path) != 0 || s.Units[via].Supply != 97 {
		t.Fatalf("Incomplete or uncharged exchange: %+v, %+v", a, b)
	}
}

// 临时穿行的骑兵会在第二十八分钟离开。步兵应保留原有终点和追加的一站。
func TestPassageTemporaryDestination(t *testing.T) {
	m := passageField(0, 2)
	m.Cells[47].Objective, m.Cells[47].Owner = true, "red"
	m.Units[2].Kind = "cavalry"
	if err := Validate(m); err != nil {
		t.Fatal(err)
	}
	s := New(m)
	issue(t, s, 0, 1)
	activate(t, s, "waypoint", 9)
	issue(t, s, 2, 8)
	advance(t, s, 15)
	if s.Units[2].At != 1 || !slices.Equal(s.Units[2].Path, []int{8}) {
		t.Fatal("Expected passing cavalry")
	}
	if u := s.Units[0]; !slices.Equal(u.Path, []int{1}) || !slices.Equal(u.Waypoints, []int{9}) || u.Progress < 13.0/24 {
		t.Fatalf("Lost queued march: %+v", u)
	}
	advance(t, s, 13)
	if s.Units[2].At != 8 || s.Units[0].At != 0 {
		t.Fatal("Overlapping departures")
	}
	advance(t, s, 1)
	if u := s.Units[0]; u.At != 1 || !slices.Equal(u.Path, []int{9}) || u.Supply != 99 {
		t.Fatalf("Lost time after departure: %+v", u)
	}
	advance(t, s, 24)
	if u := s.Units[0]; u.At != 9 || u.Supply != 98 || len(u.Path)+len(u.Waypoints) != 0 {
		t.Fatalf("Did not resume after relief: %+v", u)
	}
}

// 唯一共同邻格不可通行时，不能瞬移、挤开驻军或无限等待。
func TestPassageNoSideExit(t *testing.T) {
	m := passageField(8, 10)
	m.Cells[9].Terrain = "river"
	m.Cells[1].Objective, m.Cells[1].Owner = true, "blue"
	m.Cells[2].Objective, m.Cells[2].Owner = true, "blue"
	m.Cells[46].Objective, m.Cells[46].Owner = true, "red"
	m.Cells[47].Objective, m.Cells[47].Owner = true, "red"
	if err := Validate(m); err != nil {
		t.Fatal(err)
	}
	s := New(m)
	s.Units[0].Disruption, s.Units[2].Disruption = 6, 6
	issue(t, s, 0, 2)
	issue(t, s, 2, 1)
	advance(t, s, 45)
	if s.Units[0].At != 1 || s.Units[2].At != 2 || len(s.Units[0].Path)+len(s.Units[2].Path) != 0 || s.Units[0].Disruption+s.Units[2].Disruption != 0 {
		t.Fatal("No exit must not cause a perpetual wait")
	}
}

// 共同邻格是丘陵，绕行必须支付完整的四十八分钟。雾外敌军改变位置不能影响让路选择。
func TestPassageYieldTerrainAndFog(t *testing.T) {
	run := func(enemy int) *State {
		m := passageField(8, 10)
		m.Units[1].At = enemy
		m.Cells[9].Terrain = "hill"
		m.Cells[46].Objective, m.Cells[46].Owner = true, "red"
		if err := Validate(m); err != nil {
			t.Fatal(err)
		}
		s := New(m)
		issue(t, s, 0, 2)
		issue(t, s, 2, 1)
		advance(t, s, 71)
		if s.Units[0].At != 1 || s.Units[2].At != 2 {
			t.Fatal("Free hill crossing")
		}
		advance(t, s, 1)
		if (s.Units[0].At == 9) == (s.Units[2].At == 9) || s.Vision("blue")[enemy] {
			t.Fatal("Invalid hill detour or sight")
		}
		return s.ViewFor("blue")
	}
	if !reflect.DeepEqual(run(46), run(47)) {
		t.Fatal("Hidden enemy altered the maneuver")
	}
}
