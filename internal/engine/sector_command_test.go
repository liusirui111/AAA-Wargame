package engine

import (
	"bytes"
	"encoding/json"
	"reflect"
	"slices"
	"testing"
)

func TestSectorOrganizationAndLegacySave(t *testing.T) {
	m := victoryField()
	for _, at := range []int{16, 32} {
		u := m.Units[0]
		u.ID, u.At = map[int]string{16: "central", 32: "southern"}[at], at
		m.Units = append(m.Units, u)
	}
	for _, theater := range []string{"east", ""} {
		m.Theater = theater
		s := New(m)
		sendArmyOrder(t, s, "blue", ArmyOrder{Action: "organize"})
		if theater == "east" && len(s.Armies) != 3 || theater == "" && len(s.Armies) != 1 {
			t.Fatalf("unexpected geography for %q", theater)
		}
		for i, a := range s.Armies {
			if a.ID != i+1 || a.Sector != i+1 {
				t.Fatalf("missing sector for army %d", a.ID)
			}
		}
	}
	s := New(commandField())
	sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 8, Action: "form", UnitIDs: []string{"b"}})
	raw, err := json.Marshal(s)
	if err != nil || bytes.Contains(raw, []byte(`"sector"`)) {
		t.Fatalf("unassigned army changed legacy JSON: %v", err)
	}
	var restored State
	if err := json.Unmarshal(raw, &restored); err != nil {
		t.Fatal(err)
	}
	if err := ValidateState(&restored); err != nil || restored.Armies[0].Sector != 0 {
		t.Fatalf("invalid legacy army: %v", err)
	}
	for sector, action := range []string{"sector-0", "sector-1", "sector-2", "sector-3", "sector-0"} {
		sendArmyOrder(t, &restored, "blue", ArmyOrder{ArmyID: 8, Action: action})
		if restored.Armies[0].Sector != sector%4 || restored.Armies[0].Mode != "idle" {
			t.Fatalf("incorrect reassignment: %s", action)
		}
	}
	for _, invalid := range []int{-1, 4} {
		restored.Armies[0].Sector = invalid
		if err := ValidateState(&restored); err == nil {
			t.Fatalf("accepted invalid sector in save: %d", invalid)
		}
	}
}

func TestSectorPlansPreserveManualOrders(t *testing.T) {
	m := commandField()
	for _, extra := range []struct {
		id string
		at int
	}{{"second", 8}, {"outside", 24}, {"idle", 32}} {
		u := m.Units[0]
		u.ID, u.At = extra.id, extra.at
		m.Units = append(m.Units, u)
	}
	s := New(m)
	send := func(cmd ArmyOrder) { t.Helper(); sendArmyOrder(t, s, "blue", cmd) }
	send(ArmyOrder{ArmyID: 8, Action: "attack", UnitIDs: []string{"b", "reserve"}, Line: []int{3, 4}})
	send(ArmyOrder{ArmyID: 8, Action: "queue-defend", Line: []int{11, 12}})
	send(ArmyOrder{ArmyID: 5, Action: "defend", UnitIDs: []string{"second"}, Line: []int{10}})
	send(ArmyOrder{ArmyID: 2, Action: "attack", UnitIDs: []string{"outside"}, Line: []int{26}})
	send(ArmyOrder{ArmyID: 4, Action: "form", UnitIDs: []string{"idle"}})
	send(ArmyOrder{ArmyID: 2, Action: "sector-1"})
	for _, id := range []int{8, 5, 4} {
		send(ArmyOrder{ArmyID: id, Action: "sector-2"})
	}
	sendArmyOrder(t, s, "red", ArmyOrder{ArmyID: 8, Action: "attack", UnitIDs: []string{"r"}, Line: []int{45}})
	sendArmyOrder(t, s, "red", ArmyOrder{ArmyID: 8, Action: "sector-2"})
	issue(t, s, 2, 17)
	if err := s.Tactic("blue", "reserve", "waypoint", 18); err != nil {
		t.Fatal(err)
	}
	advance(t, s, 1)
	manual := s.Units[2]
	manual.Path = slices.Clone(manual.Path)
	manual.Waypoints = slices.Clone(manual.Waypoints)
	enemy := s.ViewFor("red")
	for _, action := range []string{"sector-pause", "sector-pause", "sector-resume", "sector-resume"} {
		send(ArmyOrder{ArmyID: 2, Action: action})
		paused := action == "sector-pause"
		for _, id := range []int{8, 5} {
			a := s.armySlot("blue", id)
			if a.Paused != paused || (len(a.Targets) == 0) != paused {
				t.Fatalf("incorrect plan state after %s: %+v", action, a)
			}
		}
		for _, u := range s.Units {
			if (u.ID == "b" || u.ID == "second") && (len(u.Path) == 0) != paused {
				t.Fatalf("unexpected movement for %s after %s", u.ID, action)
			}
		}
		a := s.armySlot("blue", 8)
		if !slices.Equal(a.Manual, []string{"reserve"}) || !reflect.DeepEqual(s.Units[2], manual) ||
			!reflect.DeepEqual(a.Queue, []ArmyStage{{Mode: "defend", Line: []int{11, 12}}}) || !slices.Equal(a.Offensive, []int{3, 4}) {
			t.Fatal("sector order changed manual march or stage queue")
		}
		if s.armySlot("blue", 2).Paused || s.armySlot("blue", 4).Paused || !reflect.DeepEqual(enemy, s.ViewFor("red")) {
			t.Fatal("sector order crossed a sector, idle plan or faction boundary")
		}
	}
}

func TestSectorCommandAtomicRejections(t *testing.T) {
	s := New(commandField())
	sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 7, Action: "attack", UnitIDs: []string{"b"}, Line: []int{2}})
	sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 7, Action: "sector-1"})
	for _, tc := range []struct {
		cmd  ArmyOrder
		want string
	}{
		{ArmyOrder{ArmyID: 0, Action: "sector-pause"}, "Invalid army order"},
		{ArmyOrder{ArmyID: 4, Action: "sector-resume"}, "Invalid army order"},
		{ArmyOrder{ArmyID: 1, Action: "sector-pause", UnitIDs: []string{"b"}}, "Invalid army order"},
		{ArmyOrder{ArmyID: 1, Action: "sector-pause", Line: []int{1}}, "Invalid army order"},
		{ArmyOrder{ArmyID: 1, Action: "sector-pause", General: 2}, "Invalid army order"},
		{ArmyOrder{ArmyID: 7, Action: "sector-2", UnitIDs: []string{"reserve"}}, "Invalid army members"},
		{ArmyOrder{ArmyID: 7, Action: "sector-4"}, "Invalid army order"},
		{ArmyOrder{ArmyID: 3, Action: "sector-1"}, "Army not found"},
		{ArmyOrder{ArmyID: 3, Action: "sector-resume"}, "No active plan"},
	} {
		rejectArmyMutation(t, s, tc.want, func() error { return s.CommandArmy("blue", tc.cmd) })
	}
	rejectArmyMutation(t, s, "No active plan", func() error {
		return s.CommandArmy("red", ArmyOrder{ArmyID: 1, Action: "sector-pause"})
	})
}
