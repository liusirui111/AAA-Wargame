package engine

import (
	"encoding/json"
	"slices"
	"testing"
)

func TestMarchingWaypoints(t *testing.T) {
	s := New(testBoard())
	issue(t, s, 0, 1)
	advance(t, s, 8)
	before := s.Units[0].Progress
	for _, at := range []int{2, 0, 8} {
		if err := s.Tactic("blue", "b", "waypoint", at); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.Tactic("blue", "b", "undo-waypoint", -1); err != nil {
		t.Fatal(err)
	}
	if before != s.Units[0].Progress || !slices.Equal(s.Units[0].Path, []int{1}) {
		t.Fatal("Appending reset current movement")
	}
	snapshot := s.ViewFor("blue")
	snapshot.Units[0].Waypoints[0] = 39
	if s.Units[0].Waypoints[0] != 2 {
		t.Fatal("Waypoints shared across views")
	}
	data, _ := json.Marshal(s)
	var saved State
	if err := json.Unmarshal(data, &saved); err != nil {
		t.Fatal(err)
	}
	s = &saved
	advance(t, s, 16)
	if s.Units[0].At != 1 || !slices.Equal(s.Units[0].Path, []int{2}) {
		t.Fatal("Failed to reach first destination")
	}
	advance(t, s, 24)
	if s.Units[0].At != 2 || !slices.Equal(s.Units[0].Path, []int{1, 0}) {
		t.Fatal("Out-and-back failed")
	}
	advance(t, s, 48)
	if s.Units[0].At != 0 || len(s.Units[0].Path)+len(s.Units[0].Waypoints) != 0 {
		t.Fatal("Route did not finish")
	}
}

func TestInvalidWaypoints(t *testing.T) {
	s := New(testBoard())
	issue(t, s, 0, 1)
	for i := range maxWaypoints {
		if err := s.Tactic("blue", "b", "waypoint", 2+i); err != nil {
			t.Fatal(err)
		}
	}
	before, _ := json.Marshal(s)
	for _, at := range []int{-1, 0, 49} {
		if err := s.Tactic("blue", "b", "waypoint", at); err == nil {
			t.Fatal("Invalid waypoint accepted")
		}
	}
	after, _ := json.Marshal(s)
	if !slices.Equal(before, after) {
		t.Fatal("Failed waypoint changed state")
	}
	for _, bad := range [][]int{{-1}, {1}, {0, 0}, {3, 4, 5, 6, 7, 8, 9}} {
		s.Units[0].Waypoints = bad
		if ValidateState(s) == nil {
			t.Fatal("Invalid route loaded")
		}
	}
	issue(t, s, 0, 12)
	if len(s.Units[0].Waypoints) != 0 {
		t.Fatal("Replacement did not cancel queue")
	}
}

func TestWaypointsSuppressedForEnemy(t *testing.T) {
	m := testBoard()
	m.Units[1].At = 2
	s := New(m)
	issue(t, s, 0, 8)
	if err := s.Tactic("blue", "b", "waypoint", 17); err != nil {
		t.Fatal(err)
	}
	for _, winner := range []string{"", "red"} {
		s.Winner = winner
		view := s.ViewFor("red")
		if len(view.Units) != 2 {
			t.Fatal("Missing visible contact")
		}
		for _, u := range view.Units {
			if len(u.Waypoints) > 0 {
				t.Fatal("Enemy route disclosed")
			}
		}
	}
}

func TestRegroupOrderRestrictions(t *testing.T) {
	s := New(testBoard())
	u := &s.Units[0]
	u.RegroupUntil = 30
	u.Disruption = 100
	if s.Order("blue", "b", 1) == nil || s.Tactic("blue", "b", "dig", -1) == nil || s.Tactic("blue", "b", "waypoint", 1) == nil {
		t.Fatal("Regrouping unit can attack")
	}
	if err := s.Tactic("blue", "b", "withdraw", 8); err != nil {
		t.Fatal(err)
	}
	advance(t, s, 29)
	if s.Units[0].At != 8 || s.Units[0].RegroupUntil != 30 {
		t.Fatal("Broken march or early release")
	}
	advance(t, s, 1)
	if s.Units[0].RegroupUntil != 0 || s.Units[0].Disruption > 50 {
		t.Fatal("Regroup did not restore organization")
	}
}

func TestStoredCampaignRules(t *testing.T) {
	s := New(testBoard())
	if err := s.CommandArmy("blue", ArmyOrder{ArmyID: 1, Action: "defend", UnitIDs: []string{"b"}, Line: []int{1}}); err != nil {
		t.Fatal(err)
	}
	if err := s.CommandArmy("blue", ArmyOrder{ArmyID: 1, Action: "queue-attack", Line: []int{3, 4}}); err != nil {
		t.Fatal(err)
	}
	a := s.armySlot("blue", 1)
	s.ViewFor("blue").Armies[0].Queue[0].Line[0] = 20
	if a.Queue[0].Line[0] != 3 {
		t.Fatal("Queue leaked through aliased snapshot")
	}
	a.Doctrine = "test"
	if ValidateState(s) == nil {
		t.Fatal("Invalid doctrine accepted")
	}
	a.Doctrine = "careful"
	a.Queue[0].Line[1] = 23
	if ValidateState(s) == nil {
		t.Fatal("Broken line accepted")
	}
	a.Queue[0].Line[1] = 4
	if err := ValidateState(s); err != nil {
		t.Fatal(err)
	}
	s.Battles = []BattleInfo{{UnitID: "b"}}
	if ValidateState(s) == nil {
		t.Fatal("Derived readout accepted in storage")
	}
}
