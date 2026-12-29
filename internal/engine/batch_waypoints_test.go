package engine

import (
	"encoding/json"
	"reflect"
	"slices"
	"testing"
)

func batchMarch(t *testing.T) *State {
	t.Helper()
	m := wideField(12, 8)
	for i, id := range []string{"x", "y"} {
		u := m.Units[0]
		u.ID, u.At = id, 12*(i+1)
		m.Units = append(m.Units, u)
	}
	s := New(m)
	issue(t, s, 0, 2)
	issue(t, s, 2, 14)
	issue(t, s, 3, 25)
	if err := s.Tactic("blue", "b", "waypoint", 3); err != nil {
		t.Fatal(err)
	}
	return s
}

func mustBatchPreview(t *testing.T, s *State, target int, ids ...string) *WaypointPreview {
	t.Helper()
	p, err := s.PreviewWaypoints("blue", ids, target)
	if err != nil {
		t.Fatal(err)
	}
	return p
}

func TestBatchWaypointSpread(t *testing.T) {
	s := batchMarch(t)
	s.Cells[27].Terrain = "river"
	input := []string{"y", "b", "x"}
	raw, _ := json.Marshal(s)
	p := mustBatchPreview(t, s, 26, input...)
	input[0] = "bad"
	leaked := p.Stops()
	leaked[0].At = -1
	again := mustBatchPreview(t, s, 26, "x", "y", "b")
	after, _ := json.Marshal(s)
	if !slices.Equal(raw, after) || !reflect.DeepEqual(p, again) {
		t.Fatal("Preview mutated state, aliased input or depended on selection order")
	}
	if want := []WaypointStop{{UnitID: "b", At: 26}, {UnitID: "x", At: 13}, {UnitID: "y", At: 37}}; !slices.Equal(p.Stops(), want) {
		t.Fatalf("Wrong spread: %+v", p.Stops())
	}
	s.Step("")
	before, enemy := s.ViewFor("blue"), s.ViewFor("red")
	if err := s.CommitWaypoints("blue", p); err != nil {
		t.Fatal(err)
	}
	for i, u := range before.Units {
		stop := p.Stops()[i]
		if stop.UnitID != u.ID {
			t.Fatal("Unexpected stop order")
		}
		before.Units[i].Waypoints = append(u.Waypoints, stop.At)
	}
	if !reflect.DeepEqual(before, s.ViewFor("blue")) || !reflect.DeepEqual(enemy, s.ViewFor("red")) {
		t.Fatal("Commit changed current march, other orders or enemy view")
	}
	if err := ValidateState(s); err != nil {
		t.Fatal(err)
	}
	rejectArmyMutation(t, s, "Preview changed", func() error { return s.CommitWaypoints("blue", p) })
}

func TestBatchWaypointAtomicValidation(t *testing.T) {
	cases := []struct {
		name, want string
		edit       func(*State)
	}{
		{"stationary", "Unit unavailable", func(s *State) { s.Units[3].setPath(nil) }},
		{"routed", "Unit unavailable", func(s *State) { s.Units[3].Routed = true }},
		{"regroup", "Unit unavailable", func(s *State) { s.Units[3].RegroupUntil = 20 }},
		{"withdraw", "Unit unavailable", func(s *State) { s.Units[3].Stance = "withdraw" }},
		{"fighting", "Unit unavailable", func(s *State) { s.Units[3].Fighting = true }},
		{"assigned", "Unit unavailable", func(s *State) {
			sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 1, Action: "form", UnitIDs: []string{"y"}})
		}},
		{"full", "Waypoint queue full", func(s *State) { s.Units[3].Waypoints = []int{26, 27, 28, 29, 30, 31} }},
		{"ended", "Game over", func(s *State) { s.Winner = "blue" }},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			s := batchMarch(t)
			p := mustBatchPreview(t, s, 26, "b", "x", "y")
			tc.edit(s)
			rejectArmyMutation(t, s, tc.want, func() error { _, err := s.PreviewWaypoints("blue", []string{"b", "x", "y"}, 26); return err })
			rejectArmyMutation(t, s, "Preview changed", func() error { return s.CommitWaypoints("blue", p) })
		})
	}
	s := batchMarch(t)
	for _, ids := range [][]string{nil, {"x"}, {"x", "x"}, make([]string, 65)} {
		rejectArmyMutation(t, s, "Invalid batch", func() error { _, err := s.PreviewWaypoints("blue", ids, 26); return err })
	}
	for _, id := range []string{"r", "missing", ""} {
		rejectArmyMutation(t, s, "Unit unavailable", func() error { _, err := s.PreviewWaypoints("blue", []string{"x", id}, 26); return err })
	}
	s.Cells[28].Terrain = "river"
	for _, at := range []int{-1, 28, 96} {
		rejectArmyMutation(t, s, "Invalid batch", func() error { _, err := s.PreviewWaypoints("blue", []string{"b", "x"}, at); return err })
	}
}

func TestBatchWaypointStaleOrders(t *testing.T) {
	for _, kind := range []string{"route", "same tail", "other seat", "arrival", "occupancy", "side"} {
		t.Run(kind, func(t *testing.T) {
			s := batchMarch(t)
			s.Units[0].Waypoints = []int{4, 5}
			p := mustBatchPreview(t, s, 26, "b", "x")
			side := "blue"
			switch kind {
			case "route":
				s.Units[0].Path = []int{1, 13, 2}
			case "same tail":
				s.Units[0].Waypoints[0] = 6
			case "other seat":
				other := mustBatchPreview(t, s, 31, "x", "y")
				if err := s.CommitWaypoints("blue", other); err != nil {
					t.Fatal(err)
				}
			case "arrival":
				advance(t, s, 24)
			case "occupancy":
				s.Units[3].At = 26
			case "side":
				side = "red"
			}
			rejectArmyMutation(t, s, "Preview changed", func() error { return s.CommitWaypoints(side, p) })
		})
	}
}

func TestBatchWaypointFogAndSpace(t *testing.T) {
	s := batchMarch(t)
	a := mustBatchPreview(t, s, 69, "x", "b")
	s.Units[1].At = 69
	if s.Vision("blue")[69] || !reflect.DeepEqual(a, mustBatchPreview(t, s, 69, "b", "x")) {
		t.Fatal("Hidden enemy affected preview")
	}
	if err := s.CommitWaypoints("blue", a); err != nil {
		t.Fatal(err)
	}
	s = batchMarch(t)
	for at := range s.Cells {
		if at != 11 && s.distance(11, at) <= 5 {
			s.Cells[at].Terrain = "river"
		}
	}
	if err := ValidateState(s); err != nil {
		t.Fatal(err)
	}
	rejectArmyMutation(t, s, "Insufficient destinations", func() error {
		_, err := s.PreviewWaypoints("blue", []string{"b", "x"}, 11)
		return err
	})
}
