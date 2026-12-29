package engine

import (
	"maps"
	"reflect"
	"slices"
	"testing"
)

// 先建立驻防，再按实战的阵亡清理和五分钟部署周期制造缺口。
func loseDefender(t *testing.T, s *State, index int) {
	t.Helper()
	s.Units = slices.Delete(s.Units, index, index+1)
	s.pruneArmies()
	advance(t, s, 5)
}

func TestReserveFastestRelief(t *testing.T) {
	s, a := deploymentField(17, 18, 19, 10, 21)
	a.Front = []int{17, 18, 19}
	s.Units[4].Kind = "cavalry"
	for _, at := range []int{18, 19, 20, 21} {
		s.Cells[at].Road = true
	}
	s.Cells[18].Terrain = "hill"
	// 近邻步兵上坡需四十八分钟，远处骑兵走三段道路只需二十七分钟，途中借道守军。
	a.Targets = map[string]int{"p0": 17, "p1": 18, "p2": 19, "p3": 10, "p4": 21}
	s.deployArmy(a)
	loseDefender(t, s, 1)
	want := map[string]int{"p0": 17, "p2": 19, "p3": 10, "p4": 18}
	if !maps.Equal(a.Targets, want) || !slices.Equal(s.Units[3].Path, []int{20, 19, 18}) || s.Units[2].Stance != "dig" {
		t.Fatalf("Wrong relief detail: %v, %+v", a.Targets, s.Units)
	}
	advance(t, s, 26)
	if s.Units[3].At != 20 || !maps.Equal(a.Targets, want) || s.Units[1].At != 19 || s.Units[1].Until != 30 {
		t.Fatalf("Replanning disturbed garrisons or relief: %v, %+v", a.Targets, s.Units)
	}
	advance(t, s, 1)
	if s.Units[3].At != 18 || s.Units[1].At != 19 {
		t.Fatal("Relief missed the scheduled arrival")
	}
}

func TestReserveEqualETA(t *testing.T) {
	s, a := deploymentField(18, 19, 20, 10, 11)
	a.Front = []int{18, 19, 20}
	s.deployArmy(a)
	loseDefender(t, s, 1)
	want := map[string]int{"p0": 18, "p2": 20, "p3": 19, "p4": 11}
	if !maps.Equal(a.Targets, want) {
		t.Fatalf("Tied reserves changed order: %v", a.Targets)
	}
	advance(t, s, 10)
	before := s.ViewFor("blue")
	s.deployArmy(a)
	if !reflect.DeepEqual(before, s.ViewFor("blue")) || s.Units[2].Progress != 10.0/24 {
		t.Fatal("Replanning reset tied relief")
	}
}

func TestReservePrioritizesObjectives(t *testing.T) {
	s, a := deploymentField(16, 17, 22)
	a.Front = []int{16, 17, 18, 19, 20, 21, 22, 23}
	for _, at := range []int{16, 17, 18} {
		s.Cells[at].Objective, s.Cells[at].Owner = true, "blue"
	}
	s.deployArmy(a)
	want := map[string]int{"p0": 16, "p1": 17, "p2": 18}
	if !maps.Equal(a.Targets, want) {
		t.Fatalf("Unprotected objective: %v", a.Targets)
	}
	// 只剩两支部队时不能为了普通空段放弃据点，也不能轮流换防。
	loseDefender(t, s, 2)
	delete(want, "p2")
	advance(t, s, 30)
	if !maps.Equal(a.Targets, want) || s.Units[0].Until != 30 || s.Units[1].Until != 30 {
		t.Fatalf("Garrisons rotated without reserves: %v", a.Targets)
	}
}

func TestReserveDoesNotPullLine(t *testing.T) {
	s, a := deploymentField(16, 17, 18, 19, 20, 21, 22, 23, 9)
	a.Front = []int{16, 17, 18, 19, 20, 21, 22, 23}
	s.Cells[23].Objective, s.Cells[23].Owner = true, "blue"
	s.deployArmy(a)
	before := maps.Clone(a.Targets)
	loseDefender(t, s, 7)
	delete(before, "p7")
	before["p8"] = 23
	if !maps.Equal(a.Targets, before) {
		t.Fatalf("Vacancy pulled other defenders: %v", a.Targets)
	}
	for _, u := range s.Units[:7] {
		if u.Stance != "dig" || u.Until != 30 || len(u.Path) > 0 {
			t.Fatalf("Garrison displaced: %+v", u)
		}
	}
}

func TestReserveCombatLoss(t *testing.T) {
	s, a := deploymentField(19, 10)
	a.Front = []int{19}
	s.Units[0].HP = 1
	s.Units[2].At = 27
	s.refreshObservation()
	s.deployArmy(a)
	advance(t, s, 4)
	if s.Units[0].At != 19 || a.Targets["p1"] != 10 {
		t.Fatal("Premature move before the combat result")
	}
	advance(t, s, 1)
	if s.Casualties.Blue.Units != 1 || !slices.Equal(a.Members, []string{"p1"}) ||
		!maps.Equal(a.Targets, map[string]int{"p1": 19}) || !slices.Equal(s.Units[0].Path, []int{19}) {
		t.Fatalf("Combat vacancy not covered: %+v, %+v", a, s.Units)
	}
	advance(t, s, 24)
	if s.Units[0].At != 19 || !s.Units[0].Fighting {
		t.Fatal("Relief did not enter combat at the gap")
	}
}

func TestReserveOrdersAndEligibility(t *testing.T) {
	s, a := deploymentField(10, 11, 18, 20, 3, 2, 1)
	a.Front = []int{19}
	a.Manual = []string{"p0"}
	s.Units[0].setPath([]int{9})
	s.Units[1].Routed = true
	s.Units[2].RegroupUntil = 30
	s.Units[3].Kind = "artillery"
	s.Units[4].Fighting = true
	s.Units[5].Stance, s.Units[5].Aim, s.Units[5].Until = "withdraw", 9, 24
	s.Units[5].setPath([]int{9})
	before := slices.Clone(s.Units)
	a.Paused = true
	s.deployArmy(a)
	if !reflect.DeepEqual(before, s.Units) || len(a.Targets) != 0 {
		t.Fatal("Paused orders changed")
	}
	a.Paused = false
	s.deployArmy(a)
	if a.Targets["p6"] != 19 || a.Targets["p3"] == 19 || len(a.Targets) != 2 {
		t.Fatalf("Unavailable reserve selected: %v", a.Targets)
	}
	for _, i := range []int{0, 1, 2, 4, 5} {
		if !reflect.DeepEqual(s.Units[i], before[i]) {
			t.Fatalf("Protected unit reassigned: %+v", s.Units[i])
		}
	}
}

func TestReserveProgressAndFog(t *testing.T) {
	run := func(enemy int) *State {
		s, a := deploymentField(17, 21)
		a.Front = []int{19}
		s.Units[2].At = enemy
		s.Units[1].setPath([]int{20})
		s.Units[1].Progress = 0.75
		a.Targets = map[string]int{"p0": 17, "p1": 20}
		s.refreshObservation()
		if s.Vision("blue")[enemy] {
			t.Fatal("Expected hidden opponent")
		}
		s.deployArmy(a)
		if !maps.Equal(a.Targets, map[string]int{"p0": 17, "p1": 19}) || s.Units[1].Progress != 0.75 {
			t.Fatalf("Partial march was ignored: %+v, %+v", a, s.Units)
		}
		return s.ViewFor("blue")
	}
	if !reflect.DeepEqual(run(47), run(46)) {
		t.Fatal("Hidden contact affected relief")
	}
}

// 在大地图上分别测量首次全线分工与已下令后的重复部署。
func BenchmarkReserveFront(b *testing.B) {
	m := aiLargeField()
	a := Army{ID: 1, Side: "blue", Mode: "defend"}
	for _, u := range m.Units {
		if u.Side == a.Side {
			a.Members = append(a.Members, u.ID)
		}
	}
	for i := range m.Width {
		a.Front = append(a.Front, 24*m.Width+i)
	}
	s := New(m)
	b.Run("opening", func(b *testing.B) {
		b.ReportAllocs()
		for b.Loop() {
			copy(s.Units, m.Units)
			a.Targets = nil
			s.deployArmy(&a)
		}
	})
	b.Run("repeat", func(b *testing.B) {
		s.deployArmy(&a)
		b.ReportAllocs()
		for b.Loop() {
			s.deployArmy(&a)
		}
	})
}
