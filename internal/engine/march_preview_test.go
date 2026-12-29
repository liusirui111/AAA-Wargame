package engine

import (
	"slices"
	"testing"
)

func TestMarchPreviewParity(t *testing.T) {
	for _, tc := range []struct {
		name    string
		setup   func(*State)
		id      string
		target  int
		minutes int
		want    string
	}{
		{"borrow bridge", nil, "b", 4, 92, ""},
		{"cavalry", func(s *State) { s.Units[0].Kind = "cavalry" }, "b", 4, 60, ""},
		{"artillery", func(s *State) { s.Units[0].Kind = "artillery" }, "b", 4, 114, ""},
		{"friend", nil, "b", 1, 0, "Occupied by friendly unit"},
		{"river", nil, "b", 8, 0, "River crossing requires a bridge"},
		{"broken bridge", func(s *State) { s.Cells[3].Terrain = "river" }, "b", 4, 0, "No route"},
		{"visible blocks", func(s *State) { s.Units[1].At = 3 }, "b", 4, 0, "No route"},
		{"visible target", func(s *State) { s.Units[1].At = 3 }, "b", 3, 56, ""},
		{"enemy", nil, "r", 4, 0, "Not your unit"},
		{"unknown", nil, "missing", 4, 0, "Not your unit"},
		{"regroup", func(s *State) { s.Units[0].RegroupUntil = 5 }, "b", 4, 0, "Unit regrouping"},
		{"routed", func(s *State) { s.Units[0].Routed = true }, "b", 4, 0, "Unit routed"},
		{"contact", func(s *State) { s.Units[0].Fighting = true }, "b", 4, 0, "Use withdrawal"},
		{"outside", nil, "b", 48, 0, "Invalid target"},
		{"same", nil, "b", 0, 0, ""},
		{"stop", nil, "b", -1, 0, ""},
		{"winner", func(s *State) { s.Winner = "blue" }, "b", 4, 0, "Game over"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			m := transitLane(1, 2)
			m.Cells[0].Road, m.Cells[1].Road, m.Cells[2].Road = true, true, true
			m.Cells[3].Terrain, m.Cells[4].Terrain = "bridge", "forest"
			s := New(m)
			if tc.setup != nil {
				tc.setup(s)
			}
			before := intelJSON(t, s)
			from, path, minutes, err := s.PreviewMarch("blue", tc.id, tc.target)
			if intelJSON(t, s) != before {
				t.Fatal("Preview modified game")
			}
			actual := s.Order("blue", tc.id, tc.target)
			if tc.want != "" {
				if err == nil || err.Error() != tc.want || actual == nil || actual.Error() != tc.want || path != nil || minutes != 0 {
					t.Fatalf("Unexpected errors: %v %v", err, actual)
				}
			} else if err != nil || actual != nil || path == nil || from != 0 || minutes != tc.minutes || !slices.Equal(path, s.Units[0].Path) {
				t.Fatalf("Wrong route: path=%v cost=%d err=%v order=%v", path, minutes, err, actual)
			}
		})
	}
}

func TestMarchPreviewUnchanged(t *testing.T) {
	s := New(testBoard())
	if err := s.CommandArmy("blue", ArmyOrder{ArmyID: 1, Action: "form", UnitIDs: []string{"b"}}); err != nil {
		t.Fatal(err)
	}
	if err := s.Order("blue", "b", 3); err != nil {
		t.Fatal(err)
	}
	if err := s.Tactic("blue", "b", "waypoint", 6); err != nil {
		t.Fatal(err)
	}
	advance(t, s, 8)
	if s.Units[0].Progress == 0 || len(s.Units[0].Waypoints) != 1 {
		t.Fatal("Missing active orders")
	}
	before := intelJSON(t, s)
	_, path, n, err := s.PreviewMarch("blue", "b", 2)
	if err != nil || n != 48 || !slices.Equal(path, []int{1, 2}) {
		t.Fatalf("Unexpected preview: %v %d %v", path, n, err)
	}
	path[0] = 47
	if intelJSON(t, s) != before {
		t.Fatal("Preview aliased route or changed command state")
	}
}
