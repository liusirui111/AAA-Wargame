package engine

import (
	"reflect"
	"slices"
	"testing"
)

func frontEdit(base, line []int) ArmyOrder {
	return ArmyOrder{ArmyID: 1, Action: "edit-front", BaseLine: base, Line: line}
}

func TestEditFrontPreservesOrders(t *testing.T) {
	m := commandField()
	for i, id := range []string{"gun", "march"} {
		u := m.Units[0]
		u.ID, u.At = id, 24+i*8
		if i == 0 {
			u.Kind, u.AutoBarrage = "artillery", true
		}
		m.Units = append(m.Units, u)
	}
	s := New(m)
	send := func(cmd ArmyOrder) { t.Helper(); sendArmyOrder(t, s, "blue", cmd) }
	send(ArmyOrder{ArmyID: 1, Action: "defend", Line: []int{2}, UnitIDs: []string{"b", "reserve", "gun", "march"}})
	send(ArmyOrder{ArmyID: 1, Action: "appoint", General: 2})
	send(ArmyOrder{ArmyID: 1, Action: "sector-2"})
	send(ArmyOrder{ArmyID: 1, Action: "doctrine-careful"})
	send(ArmyOrder{ArmyID: 1, Action: "queue-attack", Line: []int{18, 19}})
	send(ArmyOrder{ArmyID: 1, Action: "queue-defend", Line: []int{12}})
	issue(t, s, 4, 33)
	if err := s.Tactic("blue", "march", "waypoint", 34); err != nil {
		t.Fatal(err)
	}
	if err := s.Tactic("blue", "gun", "barrage", 26); err != nil {
		t.Fatal(err)
	}
	s.Step("")
	before, red := s.ViewFor("blue"), s.ViewFor("red")
	if before.Armies[0].Targets["b"] != 2 || s.Units[0].Progress == 0 {
		t.Fatal("Expected a marching center defender")
	}
	for _, tc := range []struct {
		line  []int
		newAt int
	}{{[]int{1, 2}, 1}, {[]int{2}, -1}, {[]int{2, 3}, 3}, {[]int{2}, -1}} {
		line := tc.line
		send(frontEdit(s.Armies[0].Front, line))
		after := s.ViewFor("blue")
		want, got := before.Armies[0], after.Armies[0]
		if tc.newAt >= 0 && got.Targets["reserve"] != tc.newAt {
			t.Fatalf("Reserve did not cover the new endpoint: %+v", got.Targets)
		}
		if got.Targets["b"] != 2 || !slices.Equal(got.Front, line) {
			t.Fatalf("Lost held segment: %+v", got)
		}
		want.Front, want.Progress, got.Progress = line, nil, nil
		want.Targets, got.Targets = nil, nil
		if !reflect.DeepEqual(want, got) || !reflect.DeepEqual(before.Units[0], after.Units[0]) ||
			!reflect.DeepEqual(before.Units[2:], after.Units[2:]) || !reflect.DeepEqual(red, s.ViewFor("red")) {
			t.Fatal("Endpoint edit changed unrelated orders, tactics or enemy view")
		}
		line[0] = -1
		if s.Armies[0].Front[0] < 0 {
			t.Fatal("Front aliases command data")
		}
	}
}

func TestEditFrontPausedAndRiver(t *testing.T) {
	m := commandField()
	m.Cells[1].Terrain = "river"
	s := New(m)
	sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 1, Action: "defend", Line: []int{0, 1}, UnitIDs: []string{"b", "reserve"}})
	sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 1, Action: "pause"})
	issue(t, s, 2, 17)
	// 可以延长已有的跨河线，不能缩成只有水面的防线。
	rejectArmyMutation(t, s, "Invalid line", func() error {
		return s.CommandArmy("blue", frontEdit([]int{0, 1}, []int{1}))
	})
	before := s.ViewFor("blue")
	sendArmyOrder(t, s, "blue", frontEdit([]int{0, 1}, []int{0, 1, 2}))
	a := s.Armies[0]
	if !a.Paused || len(a.Targets) != 0 || !reflect.DeepEqual(before.Units, s.ViewFor("blue").Units) ||
		!slices.Equal(a.Manual, []string{"reserve"}) {
		t.Fatal("Editing a paused front issued orders")
	}
	advance(t, s, 5)
	if len(s.Units[0].Path) != 0 || len(s.Armies[0].Targets) != 0 || !s.Armies[0].Paused {
		t.Fatal("Paused front started automatically")
	}
}

func TestEditFrontAtomicity(t *testing.T) {
	m := commandField()
	m.Cells[4].Terrain = "river"
	s := New(m)
	base := []int{1, 2, 3}
	sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 1, Action: "defend", Line: base, UnitIDs: []string{"b"}})
	reject := func(side string, cmd ArmyOrder, want string) {
		t.Helper()
		rejectArmyMutation(t, s, want, func() error { return s.CommandArmy(side, cmd) })
	}
	for _, line := range [][]int{nil, {}, {2}, {1, 3}, {1, 2, 3}, {0, 1, 2}, {2, 1}, {2, 3, 4},
		{1, 2, 3, 4}, {1, 2, 3, 2}, {0, 1, 2, 3, 11}, {1, 2, 3, 7}, {-1, 1, 2, 3}, {1, 2, 3, 48}} {
		reject("blue", frontEdit(base, line), "Invalid line")
	}
	reject("blue", frontEdit(nil, []int{1, 2}), "Invalid line")
	reject("blue", frontEdit([]int{3, 2, 1}, []int{3, 2}), "Front changed")
	cmd := frontEdit(base, []int{1, 2})
	reject("red", cmd, "Army not found")
	cmd.UnitIDs = []string{"b"}
	reject("blue", cmd, "Invalid army order")
	cmd.UnitIDs, cmd.General = nil, 1
	reject("blue", cmd, "Invalid army order")
	cmd.General, cmd.Action = 0, "defend"
	reject("blue", cmd, "Invalid army order")
	sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 1, Action: "attack", Line: []int{19}})
	reject("blue", frontEdit(base, []int{1, 2}), "No active plan")
}

func TestEditFrontLengthLimit(t *testing.T) {
	s := New(wideField(96, 6))
	line := make([]int, 96)
	for i := range line {
		line[i] = i
	}
	sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 1, Action: "defend", Line: line[:95], UnitIDs: []string{"b"}})
	sendArmyOrder(t, s, "blue", frontEdit(line[:95], line))
	rejectArmyMutation(t, s, "Invalid line", func() error {
		return s.CommandArmy("blue", frontEdit(line, append([]int{96}, line...)))
	})
}
