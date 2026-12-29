package engine

import (
	"encoding/json"
	"reflect"
	"slices"
	"testing"
)

// 上沿为单行通道，只在最右端与其余场地相通。
func transitLane(guards ...int) Scenario {
	m := testBoard()
	m.Cells[0].Objective, m.Cells[0].Owner = true, "blue"
	for i := 8; i < 15; i++ {
		m.Cells[i].Terrain = "river"
	}
	for i, at := range guards {
		v := m.Units[0]
		v.ID, v.At = "guard"+string(rune('A'+i)), at
		m.Units = append(m.Units, v)
	}
	return m
}

func TestTransitChainAndSave(t *testing.T) {
	m := transitLane(1, 2)
	m.Cells[0].Road, m.Cells[1].Road = true, true
	m.Cells[1].Terrain, m.Cells[2].Terrain = "bridge", "forest"
	s := New(m)
	issue(t, s, 0, 3)
	activate(t, s, "waypoint", 4)
	advance(t, s, 38)
	u := &s.Units[0]
	if u.At != 0 || u.Progress != 0.5 || !slices.Equal(u.Path, []int{1, 2, 3}) || u.Supply != 100 {
		t.Fatalf("Unexpected transit state: %+v", u)
	}
	for _, at := range []int{1, 2} {
		before := *u
		if err := s.Order("blue", "b", at); err == nil || !reflect.DeepEqual(before, *u) {
			t.Fatal("Friendly destination accepted or existing order lost")
		}
	}
	data, err := json.Marshal(s)
	if err != nil {
		t.Fatal(err)
	}
	var saved State
	if err = json.Unmarshal(data, &saved); err != nil {
		t.Fatal(err)
	}
	if err = ValidateState(&saved); err != nil {
		t.Fatal(err)
	}
	for _, game := range []*State{s, &saved} {
		advance(t, game, 37)
		v := &game.Units[0]
		if v.At != 0 || v.Progress != 75.0/76 || v.Supply != 100 {
			t.Fatalf("Early landing: %+v", v)
		}
		advance(t, game, 1)
		if v.At != 3 || v.Supply != 97 || v.Progress != 0 || !slices.Equal(v.Path, []int{4}) || game.Units[2].At != 1 || game.Units[3].At != 2 {
			t.Fatalf("Incorrect landing, supply or waypoint: %+v", game.Units)
		}
	}
	if !reflect.DeepEqual(*s, saved) {
		t.Fatal("Reload changed the march")
	}
}

func TestTransitExitChanges(t *testing.T) {
	m := transitLane(2)
	m.Units[2].Kind = "cavalry"
	s := New(m)
	issue(t, s, 0, 3)
	issue(t, s, 2, 1)
	advance(t, s, 14)
	u := &s.Units[0]
	if u.Progress != 14.0/48 || s.Units[2].At != 1 {
		t.Fatalf("New guard granted free progress: %+v", u)
	}
	advance(t, s, 33)
	if u.At != 0 || u.Progress != 47.0/48 {
		t.Fatal("New guard accelerated the march")
	}
	advance(t, s, 1)
	if u.At != 2 || u.Supply != 98 || !slices.Equal(u.Path, []int{3}) {
		t.Fatal("First empty exit missed")
	}
	m = transitLane(1)
	m.Units[2].Kind = "cavalry"
	m.Cells[8].Terrain = "plain"
	s = New(m)
	issue(t, s, 0, 2)
	issue(t, s, 2, 8)
	advance(t, s, 14)
	u = &s.Units[0]
	if u.At != 0 || u.Progress != 14.0/24 || s.Units[2].At != 8 {
		t.Fatalf("Vacated cell changed paid minutes: %+v", u)
	}
	advance(t, s, 9)
	if u.At != 0 || u.Progress != 23.0/24 {
		t.Fatal("Early entry after a guard left")
	}
	advance(t, s, 1)
	if u.At != 1 || u.Supply != 99 {
		t.Fatal("Missed vacated intermediate cell")
	}
	advance(t, s, 24)
	if u.At != 2 || u.Supply != 98 {
		t.Fatal("Wrong total across vacated cell")
	}
}

func TestTransitBlockersAndFog(t *testing.T) {
	m := transitLane(1, 2)
	m.Units[1].At = 3
	s := New(m)
	if err := s.Order("blue", "b", 4); err == nil {
		t.Fatal("Crossed a visible enemy")
	}
	issue(t, s, 0, 3)
	advance(t, s, 5)
	if s.Units[0].At != 0 || s.Units[0].Progress != 0 || s.Units[1].At != 3 {
		t.Fatal("Occupied enemy exit breached")
	}
	m = transitLane(1)
	m.Cells[2].Terrain = "river"
	if err := New(m).Order("blue", "b", 3); err == nil {
		t.Fatal("Transit crossed water")
	}

	run := func(enemy int) *State {
		m := transitLane(1, 2)
		m.Units[1].At = enemy
		m.Units[2].Kind, m.Units[3].Kind = "artillery", "artillery"
		s := New(m)
		if s.Vision("blue")[4] {
			t.Fatal("Expected a hidden position")
		}
		issue(t, s, 0, 6)
		advance(t, s, 22)
		return s.ViewFor("blue")
	}
	if !reflect.DeepEqual(run(4), run(47)) {
		t.Fatal("Hidden enemy altered transit")
	}
}

func TestTransitRetarget(t *testing.T) {
	m := transitLane(1)
	m.Cells[9].Terrain = "hill"
	s := New(m)
	issue(t, s, 0, 2)
	advance(t, s, 32)
	issue(t, s, 0, 9)
	u := &s.Units[0]
	if !slices.Equal(u.Path, []int{1, 9}) || u.Progress != 24.0/72 {
		t.Fatalf("Credited unrelated terrain: %+v", u)
	}
	advance(t, s, 47)
	if u.At != 0 || u.Progress != 71.0/72 {
		t.Fatal("Retargeted order arrived early")
	}
	advance(t, s, 1)
	if u.At != 9 || u.Supply != 98 {
		t.Fatal("Retargeted order did not arrive")
	}
}

// 前方观察哨离开后，原出口不再可见。两局的敌军都保持隐蔽，己方视图应逐分钟相同。
func TestTransitVacatedObserver(t *testing.T) {
	makeGame := func(enemy int) *State {
		m := transitLane(1, 2)
		m.Cells[9].Terrain = "plain"
		m.Units[1].At, m.Units[1].Kind = enemy, "cavalry"
		m.Units[2].Kind, m.Units[3].Kind = "artillery", "artillery"
		s := New(m)
		issue(t, s, 0, 6)
		issue(t, s, 3, 9)
		advance(t, s, 18)
		issue(t, s, 1, enemy-1)
		return s
	}
	a, b := makeGame(4), makeGame(47)
	for a.Minute < 47 {
		advance(t, a, 1)
		advance(t, b, 1)
		if !reflect.DeepEqual(a.ViewFor("blue"), b.ViewFor("blue")) {
			t.Fatalf("Concealed move affected the column at minute %d", a.Minute)
		}
	}
	if a.Units[1].At != 3 || a.Vision("blue")[3] || a.Units[0].At != 0 || a.Units[0].Progress != 47.0/48 {
		t.Fatalf("Unexpected approach to a hidden exit: %+v", a.Units)
	}
	advance(t, a, 1)
	if a.Units[0].At != 2 || !a.Units[0].Fighting || a.Units[1].At != 3 {
		t.Fatal("Column failed to stop on contact")
	}
}

func TestTransitSimultaneousArrival(t *testing.T) {
	m := transitLane(1, 3, 4)
	s := New(m)
	issue(t, s, 0, 2)
	issue(t, s, 4, 2)
	advance(t, s, 48)
	a, b := s.Units[0], s.Units[4]
	if (a.At == 2) == (b.At == 2) || len(a.Path)+len(b.Path) != 0 || a.Supply+b.Supply != 198 || s.Units[2].At != 1 || s.Units[3].At != 3 {
		t.Fatalf("Invalid contested transit: %+v", s.Units)
	}
}
