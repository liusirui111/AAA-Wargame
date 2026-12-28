package engine

import (
	"bytes"
	"encoding/json"
	"reflect"
	"slices"
	"testing"
)

func sendArmyOrder(t *testing.T, s *State, side string, cmd ArmyOrder) {
	t.Helper()
	if err := s.CommandArmy(side, cmd); err != nil {
		t.Fatalf("Army order %+v failed: %v", cmd, err)
	}
	if err := ValidateState(s); err != nil {
		t.Fatalf("Army order %+v left invalid state: %v", cmd, err)
	}
}

func rejectArmyMutation(t *testing.T, s *State, want string, run func() error) {
	t.Helper()
	before, err := json.Marshal(s)
	if err != nil {
		t.Fatal(err)
	}
	if err = run(); err == nil || err.Error() != want {
		t.Fatalf("Expected %q, got %v", want, err)
	}
	after, err := json.Marshal(s)
	if err != nil || !bytes.Equal(before, after) {
		t.Fatalf("Rejected command mutated state: %v", err)
	}
}

func TestArmyOrderAtomicity(t *testing.T) {
	m := commandField()
	m.Cells[3].Terrain = "river"
	s := New(m)
	sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 1, Action: "defend", UnitIDs: []string{"b"}, Line: []int{1, 2, 3, 4}})
	sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 1, Action: "appoint", General: 2})
	sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 8, Action: "form", UnitIDs: []string{"reserve"}})
	advance(t, s, 3)
	for _, tc := range []struct {
		side string
		cmd  ArmyOrder
		want string
	}{
		{"green", ArmyOrder{ArmyID: 1, Action: "clear"}, "Invalid army"},
		{"blue", ArmyOrder{ArmyID: 0, Action: "pause"}, "Invalid army"},
		{"blue", ArmyOrder{ArmyID: 9, Action: "pause"}, "Invalid army"},
		{"red", ArmyOrder{ArmyID: 1, Action: "clear"}, "Army not found"},
		{"blue", ArmyOrder{ArmyID: 1, Action: "form", UnitIDs: []string{"reserve"}}, "Army slot occupied"},
		{"blue", ArmyOrder{ArmyID: 1, Action: "attack", UnitIDs: []string{"reserve"}, Line: []int{1}}, "Army slot occupied"},
		{"blue", ArmyOrder{ArmyID: 2, Action: "form"}, "Invalid army members"},
		{"blue", ArmyOrder{ArmyID: 2, Action: "defend", Line: []int{1}}, "Army not found"},
		{"blue", ArmyOrder{ArmyID: 1, Action: "run"}, "Invalid army order"},
		{"blue", ArmyOrder{ArmyID: 1, Action: "appoint", General: 4}, "Invalid general"},
		{"blue", ArmyOrder{ArmyID: 1, Action: "appoint", General: -1}, "Invalid general"},
		{"blue", ArmyOrder{ArmyID: 1, Action: "disband", General: 1}, "Invalid army order"},
		{"blue", ArmyOrder{ArmyID: 1, Action: "pause", Line: []int{1}}, "Invalid army order"},
		{"blue", ArmyOrder{ArmyID: 8, Action: "resume"}, "No active plan"},
		{"blue", ArmyOrder{ArmyID: 1, Action: "assign", UnitIDs: []string{"reserve", "reserve"}}, "Invalid army members"},
		{"blue", ArmyOrder{ArmyID: 1, Action: "remove", UnitIDs: []string{"b", "reserve"}}, "Invalid army members"},
		{"blue", ArmyOrder{ArmyID: 2, Action: "attack", UnitIDs: []string{"b", "r"}, Line: []int{2}}, "Invalid army members"},
		{"blue", ArmyOrder{ArmyID: 1, Action: "assign", UnitIDs: []string{"reserve", "r"}}, "Invalid army members"},
		{"blue", ArmyOrder{ArmyID: 1, Action: "assign", UnitIDs: []string{"reserve", "missing"}}, "Invalid army members"},
	} {
		rejectArmyMutation(t, s, tc.want, func() error { return s.CommandArmy(tc.side, tc.cmd) })
	}
	for _, line := range [][]int{nil, {-1}, {48}, {3}, {0, 1, 0}, {7, 8}, {2, 4}, make([]int, 97)} {
		for _, cmd := range []ArmyOrder{
			{ArmyID: 1, Action: "attack", Line: line},
			{ArmyID: 2, Action: "defend", Line: line, UnitIDs: []string{"b", "reserve"}},
		} {
			rejectArmyMutation(t, s, "Invalid line", func() error { return s.CommandArmy("blue", cmd) })
		}
	}
	s.Winner = "red"
	rejectArmyMutation(t, s, "Game over", func() error { return s.CommandArmy("blue", ArmyOrder{ArmyID: 1, Action: "disband"}) })
}

func TestArmyGeneralTransferAndMembership(t *testing.T) {
	m := commandField()
	extra := m.Units[0]
	extra.ID, extra.At = "extra", 32
	m.Units = append(m.Units, extra)
	s := New(m)
	send := func(cmd ArmyOrder) { t.Helper(); sendArmyOrder(t, s, "blue", cmd) }
	if err := s.Appoint("blue", "extra", 1); err != nil {
		t.Fatal(err)
	}
	send(ArmyOrder{ArmyID: 1, Action: "form", UnitIDs: []string{"b", "reserve"}})
	sendArmyOrder(t, s, "red", ArmyOrder{ArmyID: 1, Action: "form", UnitIDs: []string{"r"}})
	sendArmyOrder(t, s, "red", ArmyOrder{ArmyID: 1, Action: "appoint", General: 1})
	send(ArmyOrder{ArmyID: 1, Action: "appoint", General: 1})
	if s.Units[3].General != 0 || s.Units[0].General != 1 || s.Units[2].General != 1 || s.Units[1].General != 1 {
		t.Fatal("Independent appointment was not transferred to the entire army")
	}
	rejectArmyMutation(t, s, "Use army appointment", func() error { return s.Tactic("blue", "b", "appoint", 0) })
	if err := s.Appoint("blue", "extra", 1); err != nil {
		t.Fatal(err)
	}
	if s.armySlot("blue", 1).General != 0 || s.Units[0].General != 0 || s.Units[2].General != 0 || s.Units[3].General != 1 {
		t.Fatal("Independent appointment left a duplicate army command")
	}
	send(ArmyOrder{ArmyID: 2, Action: "form", UnitIDs: []string{"extra"}})
	if s.Units[3].General != 0 {
		t.Fatal("New member kept independent commander")
	}
	send(ArmyOrder{ArmyID: 1, Action: "appoint", General: 2})
	send(ArmyOrder{ArmyID: 2, Action: "appoint", General: 2})
	if s.armySlot("blue", 1).General != 0 || s.Units[0].General != 0 || s.Units[2].General != 0 {
		t.Fatal("Old army retained its transferred commander")
	}
	send(ArmyOrder{ArmyID: 2, Action: "assign", UnitIDs: []string{"reserve"}})
	if !slices.Equal(s.armySlot("blue", 1).Members, []string{"b"}) || s.Units[2].General != 2 {
		t.Fatal("Transferred member did not inherit command")
	}
	send(ArmyOrder{ArmyID: 2, Action: "remove", UnitIDs: []string{"reserve"}})
	if s.Units[2].General != 0 {
		t.Fatal("Released member retained a general")
	}
	send(ArmyOrder{ArmyID: 2, Action: "assign", UnitIDs: []string{"b"}})
	if s.armySlot("blue", 1) != nil {
		t.Fatal("Empty source army survived transfer")
	}
	send(ArmyOrder{ArmyID: 2, Action: "appoint", General: 0})
	send(ArmyOrder{ArmyID: 2, Action: "appoint", General: 3})
	send(ArmyOrder{ArmyID: 2, Action: "disband"})
	if len(s.Armies) != 1 || s.Armies[0].Side != "red" || s.Units[1].General != 1 || s.Units[3].General != 0 || s.Units[0].General != 0 {
		t.Fatal("Disband changed unrelated faction or left a commander")
	}
}

func TestArmyLineLifecycleAndManualControl(t *testing.T) {
	s := New(suppliedField())
	ids, line := []string{"b"}, []int{1}
	send := func(cmd ArmyOrder) { t.Helper(); sendArmyOrder(t, s, "blue", cmd) }
	send(ArmyOrder{ArmyID: 1, Action: "defend", UnitIDs: ids, Line: line})
	ids[0], line[0] = "r", 47
	a := s.armySlot("blue", 1)
	if a.Members[0] != "b" || a.Front[0] != 1 || a.Targets["b"] != 1 || !slices.Equal(s.Units[0].Path, []int{1}) {
		t.Fatal("First deployment was deferred or aliased input")
	}
	advance(t, s, 5)
	if s.Units[0].Progress != 5.0/24 {
		t.Fatal("Periodic deployment lost march progress")
	}
	rejectArmyMutation(t, s, "Invalid target", func() error { return s.Order("blue", "b", 48) })
	rejectArmyMutation(t, s, "Wrong unit kind", func() error { return s.Tactic("blue", "b", "scout", -1) })
	issue(t, s, 0, 8)
	issue(t, s, 0, 8)
	advance(t, s, 10)
	if !slices.Equal(a.Manual, []string{"b"}) || len(a.Targets) != 0 || !slices.Equal(s.Units[0].Path, []int{8}) {
		t.Fatal("Replanning took control from a manual order")
	}
	send(ArmyOrder{ArmyID: 1, Action: "resume"})
	if len(a.Manual) != 0 || a.Targets["b"] != 1 {
		t.Fatal("Resume did not restore control")
	}
	send(ArmyOrder{ArmyID: 1, Action: "attack", Line: []int{2, 3}})
	if !slices.Equal(a.Front, []int{1}) || !slices.Equal(a.Offensive, []int{2, 3}) || a.Mode != "attack" {
		t.Fatal("Attack lost staging line")
	}
	send(ArmyOrder{ArmyID: 1, Action: "pause"})
	advance(t, s, 10)
	if !a.Paused || len(a.Offensive) != 2 || len(s.Units[0].Path) != 0 || s.Units[0].Progress != 0 {
		t.Fatal("Pause did not stop movement or keep line")
	}
	activate(t, s, "dig", -1)
	if !slices.Contains(a.Manual, "b") {
		t.Fatal("Tactic failed to take manual control")
	}
	send(ArmyOrder{ArmyID: 1, Action: "defend", Line: []int{1}})
	if a.Paused || len(a.Manual) != 0 || len(a.Offensive) != 0 || a.Mode != "defend" || len(s.Units[0].Path) != 1 {
		t.Fatal("Redraw failed to replace offensive or restart deployment")
	}
	advance(t, s, 25)
	if s.Units[0].At != 1 || s.Units[0].Stance != "dig" {
		t.Fatal("Missing five-minute defensive deployment")
	}
	activate(t, s, "cancel", -1)
	advance(t, s, 5)
	if s.Units[0].Stance != "" || len(a.Manual) != 1 {
		t.Fatal("Plan reclaimed manually cancelled work")
	}
	send(ArmyOrder{ArmyID: 1, Action: "clear"})
	if a.Mode != "idle" || a.Paused || len(a.Front)+len(a.Offensive)+len(a.Targets)+len(a.Manual) != 0 {
		t.Fatal("Clear retained plan metadata")
	}
}

func TestArmyPausedSaveResume(t *testing.T) {
	s := New(suppliedField())
	sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 3, Action: "attack", UnitIDs: []string{"b"}, Line: []int{2}})
	issue(t, s, 0, 8)
	sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 3, Action: "pause"})
	data, err := json.Marshal(s)
	if err != nil {
		t.Fatal(err)
	}
	var saved State
	if err := json.Unmarshal(data, &saved); err != nil {
		t.Fatal(err)
	}
	if err := ValidateState(&saved); err != nil {
		t.Fatal(err)
	}
	advance(t, &saved, 10)
	a := saved.armySlot("blue", 3)
	if a == nil || !a.Paused || !slices.Equal(a.Offensive, []int{2}) || !slices.Equal(a.Manual, []string{"b"}) || len(saved.Units[0].Path) != 0 {
		t.Fatal("Paused army lost its plan or started moving on reload")
	}
	sendArmyOrder(t, &saved, "blue", ArmyOrder{ArmyID: 3, Action: "resume"})
	if a.Paused || len(a.Manual) != 0 || a.Targets["b"] != 2 || len(saved.Units[0].Path) == 0 {
		t.Fatal("Resuming a saved army failed to restore its orders")
	}
}

func TestArmyCombatGeneralTransfer(t *testing.T) {
	m := commandField()
	extra := m.Units[0]
	extra.ID, extra.At = "extra", 32
	m.Units = append(m.Units, extra)
	s := New(m)
	if err := s.Appoint("blue", "b", 1); err != nil {
		t.Fatal(err)
	}
	s.Units[1].At = 1
	s.refreshObservation()
	sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 1, Action: "form", UnitIDs: []string{"reserve"}})
	sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 1, Action: "appoint", General: 2})
	rejectArmyMutation(t, s, "Unit in combat", func() error {
		return s.CommandArmy("blue", ArmyOrder{ArmyID: 1, Action: "appoint", General: 1})
	})
	sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 1, Action: "assign", UnitIDs: []string{"b"}})
	if !s.Units[0].Fighting || s.Units[0].General != 2 {
		t.Fatal("Engaged recruit failed to inherit the army commander")
	}
	rejectArmyMutation(t, s, "Unit in combat", func() error { return s.Appoint("blue", "extra", 2) })
	sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 1, Action: "appoint", General: 3})
}

func TestArmyRetreatSurvivesPlanChange(t *testing.T) {
	m := commandField()
	m.Units[0].At, m.Units[1].At = 1, 0
	s := New(m)
	send := func(cmd ArmyOrder) { t.Helper(); sendArmyOrder(t, s, "blue", cmd) }
	send(ArmyOrder{ArmyID: 1, Action: "attack", UnitIDs: []string{"b", "reserve"}, Line: []int{4}})
	send(ArmyOrder{ArmyID: 1, Action: "appoint", General: 3})
	if !s.Units[0].Fighting || len(s.Units[0].Path) != 0 || len(s.Units[2].Path) == 0 {
		t.Fatal("One engaged unit blocked group deployment or marched through contact")
	}
	activate(t, s, "withdraw", 2)
	advance(t, s, 3)
	before := s.Units[0]
	send(ArmyOrder{ArmyID: 1, Action: "pause"})
	send(ArmyOrder{ArmyID: 1, Action: "resume"})
	send(ArmyOrder{ArmyID: 1, Action: "defend", Line: []int{10}})
	send(ArmyOrder{ArmyID: 1, Action: "clear"})
	if !reflect.DeepEqual(s.Units[0], before) {
		t.Fatal("Plan change interrupted withdrawal")
	}
	advance(t, s, 21)
	if s.Units[0].At != 2 || s.Units[0].HP == 100 || s.Units[0].Stance != "" {
		t.Fatal("Retreat or automatic fire stopped during army commands")
	}
}

func TestArmyCasualtyCleanup(t *testing.T) {
	m := commandField()
	m.Units[0].HP = 1
	m.Units[1].At = 1
	s := New(m)
	sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 1, Action: "attack", UnitIDs: []string{"b", "reserve"}, Line: []int{3}})
	sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 1, Action: "appoint", General: 1})
	issue(t, s, 0, -1)
	advance(t, s, 5)
	a := s.armySlot("blue", 1)
	if a == nil || !slices.Equal(a.Members, []string{"reserve"}) || len(a.Manual) != 0 || a.General != 1 || s.Units[1].General != 1 {
		t.Fatal("Casualty left stale membership or lost surviving command")
	}
	m.Units = m.Units[:2]
	s = New(m)
	sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 1, Action: "form", UnitIDs: []string{"b"}})
	sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 1, Action: "appoint", General: 2})
	advance(t, s, 5)
	if s.Winner != "red" || len(s.Armies) != 0 {
		t.Fatal("Eliminated army remained in final state")
	}
}

func TestArmyMaximumLineAndFog(t *testing.T) {
	m := wideField(96, 64)
	line := make([]int, 96)
	for i := range line {
		line[i] = i + 96
	}
	s := New(m)
	sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 8, Action: "attack", UnitIDs: []string{"b"}, Line: line})
	if len(s.Armies[0].Offensive) != 96 || len(s.Armies[0].Front) != 0 {
		t.Fatal("Maximum offensive line rejected")
	}
	rejectArmyMutation(t, s, "Invalid line", func() error {
		return s.CommandArmy("blue", ArmyOrder{ArmyID: 8, Action: "defend", Line: append(line, 192)})
	})
	m = suppliedField()
	m.Units[1].At = 4
	first := New(m)
	m.Units[1].At = 6
	second := New(m)
	for _, v := range []*State{first, second} {
		enemy := v.ViewFor("red")
		sendArmyOrder(t, v, "blue", ArmyOrder{ArmyID: 1, Action: "attack", UnitIDs: []string{"b"}, Line: []int{7}})
		sendArmyOrder(t, v, "blue", ArmyOrder{ArmyID: 1, Action: "appoint", General: 1})
		if !reflect.DeepEqual(v.ViewFor("red"), enemy) {
			t.Fatal("Enemy learned of army formation or appointment")
		}
	}
	if !reflect.DeepEqual(first.ViewFor("blue"), second.ViewFor("blue")) {
		t.Fatal("Hidden enemy influenced army route")
	}
}
