package engine

import (
	"bytes"
	"encoding/json"
	"reflect"
	"slices"
	"testing"
)

// 从三号格向七号城行军；第六分钟零号城开放，首次换向应完全沿用原规则。
func turnedRoutState(t *testing.T) *State {
	t.Helper()
	m := testBoard()
	// 保持无人过半，避免手动改变空城归属时同时改变守时胜负条件。
	for _, at := range []int{36, 37, 38} {
		m.Cells[at].Objective = true
	}
	m.Units[0].At = 3
	m.Cells[7], m.Cells[0], m.Cells[4] = routTown("blue"), routTown(""), routTown("")
	s := New(m)
	u := &s.Units[0]
	u.Disruption = 100
	s.startRegroup()
	s.routeBrokenUnits()
	advance(t, s, 5)
	if u.RoutTurned || u.Progress != 5.0/24 || u.Path[0] != 4 {
		t.Fatal("Unexpected initial direction")
	}
	s.Cells[0].Owner = "blue"
	advance(t, s, 1)
	if !u.RoutTurned || u.Progress != 0 || !slices.Equal(u.Path, []int{2, 1, 0}) {
		t.Fatalf("Missed first turn: %+v", u)
	}
	return s
}

func TestRoutTurnCommitment(t *testing.T) {
	s := turnedRoutState(t)
	advance(t, s, 4)
	s.Cells[4].Owner = "blue"
	raw, err := json.Marshal(s)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Contains(raw, []byte(`"routTurned":true`)) {
		t.Fatal("Missing turn history")
	}
	var restored State
	if err = json.Unmarshal(raw, &restored); err != nil {
		t.Fatal(err)
	}
	if err = ValidateState(&restored); err != nil {
		t.Fatal(err)
	}
	for _, state := range []*State{s, &restored} {
		advance(t, state, 1)
		u := &state.Units[0]
		if !u.RoutTurned || u.Path[0] != 2 || u.Progress != 5.0/24 {
			t.Fatalf("Unnecessary second reversal: %+v", u)
		}
		advance(t, state, 19)
		if u.At != 2 || u.RoutTurned || u.Progress != 0 {
			t.Fatalf("Did not clear after crossing: %+v", u)
		}
	}
	if !reflect.DeepEqual(s.ViewFor("blue"), restored.ViewFor("blue")) {
		t.Fatal("Save changed the next step")
	}
}

func TestRoutTurnEmergency(t *testing.T) {
	for _, tc := range []string{"captured", "occupied-town", "occupied-next", "sealed-branch", "no-town", "tail", "zero-progress"} {
		t.Run(tc, func(t *testing.T) {
			s := turnedRoutState(t)
			if tc != "zero-progress" {
				advance(t, s, 3)
			}
			s.Cells[4].Owner = "blue"
			switch tc {
			case "captured":
				s.Cells[0].Owner = "red"
			case "occupied-town":
				guard := s.Units[1]
				guard.Side = "blue"
				guard.At = 0
				guard.ID = "guard"
				s.Units = append(s.Units, guard)
			case "occupied-next":
				s.Units[1].At = 2
			case "sealed-branch":
				s.Units[1].At = 1
				s.Cells[9].Terrain = "river"
				s.Cells[10].Terrain = "river"
			case "no-town":
				for _, at := range []int{0, 4, 7} {
					s.Cells[at].Owner = "red"
				}
			case "tail":
				s.Units[1].At = 1
			}
			s.routeBrokenUnits()
			u := &s.Units[0]
			switch tc {
			case "no-town":
				if u.RoutTo != nil || u.RoutTurned || len(u.Path) != 0 || u.Progress != 0 {
					t.Fatal("Kept unreachable destination")
				}
			case "tail":
				if !u.RoutTurned || len(u.Path) < 2 || u.Path[0] != 2 || slices.Contains(u.Path, 1) || u.Progress != 3.0/24 {
					t.Fatalf("Invalid detour: %+v", u)
				}
			default:
				if !slices.Equal(u.Path, []int{4}) || u.Progress != 0 {
					t.Fatalf("Missed required change: %+v", u)
				}
			}
			if err := ValidateState(s); err != nil {
				t.Fatal(err)
			}
		})
	}
}

func TestRoutTurnPrivateHistory(t *testing.T) {
	s := turnedRoutState(t)
	advance(t, s, 4)
	for _, winner := range []string{"", "blue"} {
		s.Winner = winner
		for _, side := range []string{"blue", "red", "viewer"} {
			raw, err := json.Marshal(s.ViewFor(side))
			if err != nil || bytes.Contains(raw, []byte("routTurned")) {
				t.Fatalf("Private history sent to %s", side)
			}
		}
	}
	s.Winner = ""
	if !s.Units[0].RoutTurned {
		t.Fatal("View changed authoritative history")
	}
	m := testBoard()
	m.Units[0].RoutTurned = true
	if Validate(m) == nil {
		t.Fatal("Turn accepted on new map")
	}
	s.Units[1].RoutTurned = true
	if ValidateState(s) == nil {
		t.Fatal("Turn accepted on non-routed unit")
	}
}

// 在非存档字段的对照中，除去换向标记后两个局面完全相同，下一次改道却应不同。
func TestRoutTurnLegacy(t *testing.T) {
	s := turnedRoutState(t)
	advance(t, s, 4)
	s.Cells[4].Owner = "blue"
	raw, err := json.Marshal(s)
	if err != nil {
		t.Fatal(err)
	}
	raw = bytes.ReplaceAll(raw, []byte(`"routTurned":true,`), nil)
	var old State
	if err = json.Unmarshal(raw, &old); err != nil {
		t.Fatal(err)
	}
	if err = ValidateState(&old); err != nil {
		t.Fatal(err)
	}
	if old.Units[0].RoutTurned || !reflect.DeepEqual(old.ViewFor("blue"), s.ViewFor("blue")) {
		t.Fatal("Legacy state changed visible inputs")
	}
	old.routeBrokenUnits()
	s.routeBrokenUnits()
	if old.Units[0].Path[0] != 4 || s.Units[0].Path[0] != 2 {
		t.Fatal("Lost difference between first and repeated turns")
	}
}

// 复验一号观察到的反向空城。先前转过向时，失守也必须立即解除本段限制。
func TestRoutTurnOppositeVacancy(t *testing.T) {
	for _, already := range []bool{false, true} {
		name := "first"
		if already {
			name = "repeated"
		}
		t.Run(name, func(t *testing.T) {
			m := passageField(2, 1)
			m.Cells[1], m.Cells[4] = routTown("blue"), routTown("blue")
			m.Units[1].At, m.Units[1].Kind, m.Units[2].Kind = 5, "cavalry", "cavalry"
			if err := Validate(m); err != nil {
				t.Fatal(err)
			}
			s := New(m)
			u := &s.Units[0]
			u.HP, u.Disruption = 77, 100
			s.startRegroup()
			s.routeBrokenUnits()
			issue(t, s, 1, 4)
			issue(t, s, 2, 0)
			advance(t, s, 13)
			if !slices.Equal(u.Path, []int{3, 4}) || u.Progress != 13.0/24 || u.HP != 77 {
				t.Fatalf("Unexpected initial leg: %+v", u)
			}
			u.RoutTurned = already
			advance(t, s, 1)
			if s.Cells[4].Owner != "red" || s.Units[2].At != 0 || u.At != 2 || u.Progress != 0 || !slices.Equal(u.Path, []int{1}) || u.RoutTo == nil || *u.RoutTo != 1 {
				t.Fatalf("Delayed reversal: %+v", u)
			}
			advance(t, s, 23)
			if u.At != 2 || u.Progress != 23.0/24 || !u.Routed {
				t.Fatal("Early arrival")
			}
			advance(t, s, 1)
			if s.Minute != 38 || u.At != 1 || u.HP != 77 || u.RegroupUntil != 68 || u.Routed || u.RoutTurned || u.RoutTo != nil || len(u.Path) != 0 {
				t.Fatalf("Unexpected arrival: %+v", u)
			}
			t.Logf("Captured at minute 14, arrived at minute %d HP=%d regroup=%d", s.Minute, u.HP, u.RegroupUntil)
		})
	}
}
