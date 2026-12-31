package engine

import (
	"encoding/json"
	"reflect"
	"testing"
)

func focusField(t *testing.T) *State {
	t.Helper()
	m := suppliedField()
	m.Cells[0].Terrain = "hill"
	m.Units[0].Kind = "artillery"
	m.Units[1].At = 1
	other := m.Units[1]
	other.ID, other.Name, other.At = "second", "守备队", 2
	m.Units = append(m.Units, other)
	s := New(m)
	sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 1, Action: "form", UnitIDs: []string{"b"}})
	return s
}

func TestFocusFireChangesTargetWithoutMoving(t *testing.T) {
	s := focusField(t)
	disableAutoBarrages(t, s)
	prior := s.Units[0]
	if info := s.BattleReadout("blue"); len(info) != 1 || info[0].At != 1 {
		t.Fatalf("Wrong default target: %+v", info)
	}
	line := []int{2}
	stageOrder(t, s, "focus-fire", line...)
	line[0] = 4
	if a := s.Armies[0]; a.FireAt == nil || *a.FireAt != 2 || a.Mode != "idle" || !reflect.DeepEqual(prior, s.Units[0]) {
		t.Fatalf("Focus changed unrelated state: %+v", a)
	}
	blue := s.ViewFor("blue")
	if len(blue.Battles) != 1 || blue.Battles[0].At != 2 || len(s.ViewFor("red").Armies) != 0 || blue.Armies[0].FireAt == nil {
		t.Fatal("Priority missing or disclosed to opponent")
	}
	*blue.Armies[0].FireAt = 0
	saved, err := json.Marshal(s)
	if err != nil {
		t.Fatal(err)
	}
	var restored State
	if err = json.Unmarshal(saved, &restored); err != nil {
		t.Fatal(err)
	}
	if err = ValidateState(&restored); err != nil {
		t.Fatal(err)
	}
	advance(t, &restored, 5)
	if restored.Units[1].HP != 100 || restored.Units[2].HP != 95 {
		t.Fatalf("Wrong defender lost strength: %+v", restored.Units)
	}
	stageOrder(t, s, "clear-focus")
	if s.Armies[0].FireAt != nil || s.BattleReadout("blue")[0].At != 1 {
		t.Fatal("Default targeting did not resume")
	}
}

func TestFocusReleaseAndPrivacy(t *testing.T) {
	s := focusField(t)
	stageOrder(t, s, "focus-fire", 2)
	s.Cells[0].Terrain = "plain"
	s.refreshObservation()
	if s.Armies[0].FireAt != nil || s.BattleReadout("blue")[0].At != 1 {
		t.Fatal("Lost contact did not release focus")
	}
	for _, at := range []int{0, 2, 3, -1, 999} {
		rejectArmyMutation(t, s, "Focus target unavailable", func() error {
			return s.CommandArmy("blue", ArmyOrder{ArmyID: 1, Action: "focus-fire", Line: []int{at}})
		})
	}
	at := 2
	s.Armies[0].FireAt = &at
	if ValidateState(s) == nil {
		t.Fatal("Restore exposed a hidden priority target")
	}
	s = focusField(t)
	stageOrder(t, s, "defend", 0)
	stageOrder(t, s, "queue-attack", 8)
	stageOrder(t, s, "focus-fire", 2)
	if len(s.Armies[0].Queue) != 1 {
		t.Fatal("Focus replaced the plan")
	}
	if err := s.Order("blue", "b", -1); err != nil {
		t.Fatal(err)
	}
	if s.Armies[0].FireAt != nil || len(s.Armies[0].Manual) != 1 {
		t.Fatal("Manual override retained automated focus")
	}
}

func TestFocusManualHandoff(t *testing.T) {
	for _, action := range []string{"waypoint", "cancel"} {
		s := focusField(t)
		stageOrder(t, s, "defend", 0)
		stageOrder(t, s, "focus-fire", 2)
		target := -1
		if action == "waypoint" {
			s.Units[0].setPath([]int{8})
			target = 16
		}
		if err := s.Tactic("blue", "b", action, target); err != nil {
			t.Fatal(err)
		}
		if s.Armies[0].FireAt != nil || len(s.Armies[0].Manual) != 1 {
			t.Fatalf("Focus survived manual %s", action)
		}
		if err := ValidateState(s); err != nil {
			t.Fatalf("Invalid state after %s: %v", action, err)
		}
	}
}
