package engine

import (
	"encoding/json"
	"reflect"
	"slices"
	"testing"
)

func marchStops(s *State) []Event {
	var out []Event
	for _, e := range s.Events {
		if e.Category == "march-stop" {
			out = append(out, e)
		}
	}
	return out
}

func stoppedMarch(t *testing.T, side string, next bool, queue []int) *State {
	t.Helper()
	m := passageField(0, 2)
	m.Units[2].Kind = "cavalry"
	m.Cells[47].Objective, m.Cells[47].Owner = true, "red"
	if side == "red" {
		m.Units[0].Side, m.Units[2].Side, m.Units[1].Side = "red", "red", "blue"
		m.Cells[0].Owner, m.Cells[47].Owner = "red", "blue"
	}
	s := New(m)
	issue(t, s, 0, 1)
	for _, at := range queue {
		if err := s.Tactic(side, s.Units[0].ID, "waypoint", at); err != nil {
			t.Fatal(err)
		}
	}
	if !next {
		issue(t, s, 2, 1)
	}
	advance(t, s, 30)
	return s
}

func TestMarchStopHistory(t *testing.T) {
	for _, side := range []string{"blue", "red"} {
		for _, tc := range []struct {
			name   string
			next   bool
			queue  []int
			at     int
			reason string
		}{
			{"current", false, nil, 0, "前路受阻，停止行军。"},
			{"current-queued", false, []int{3, 4, 5, 6, 7, 15}, 0, "前路受阻，停止行军。已取消后续6站。"},
			{"next", true, []int{2}, 1, "下一站受阻，已停止行军。"},
			{"next-queued", true, []int{2, 3, 4}, 1, "下一站受阻，已停止行军。已取消后续2站。"},
		} {
			t.Run(side+"-"+tc.name, func(t *testing.T) {
				s := stoppedMarch(t, side, tc.next, tc.queue)
				u := s.Units[0]
				if u.At != tc.at || len(u.Path)+len(u.Waypoints) != 0 || u.Progress != 0 {
					t.Fatal("Unexpected march result")
				}
				events := marchStops(s)
				if len(events) != 1 {
					t.Fatal("Expected one march stop")
				}
				e := events[0]
				if e.UnitID != u.ID || e.Text != u.Name+tc.reason || e.At == nil || *e.At != tc.at || e.From != nil || e.Calc != "" || e.Audience != side {
					t.Fatalf("Wrong march stop: %+v", e)
				}
				data, err := json.Marshal(s)
				if err != nil {
					t.Fatal(err)
				}
				var restored State
				if err = json.Unmarshal(data, &restored); err != nil {
					t.Fatal(err)
				}
				if err = ValidateState(&restored); err != nil {
					t.Fatal(err)
				}
				if !reflect.DeepEqual(restored.Events, s.Events) {
					t.Fatal("Changed event history")
				}
				for _, viewer := range []string{"blue", "red", "", "viewer"} {
					got := marchStops(restored.ViewFor(viewer))
					if viewer != side {
						if len(got) != 0 {
							t.Fatal("Private march stop exposed")
						}
						continue
					}
					want := e
					want.Audience = ""
					if !reflect.DeepEqual(got, []Event{want}) {
						t.Fatal("Missing own march stop")
					}
					*got[0].At = 40
					if *marchStops(&restored)[0].At != tc.at {
						t.Fatal("Aliased stop location")
					}
				}
			})
		}
	}
}

func TestMarchStopTemporaryWait(t *testing.T) {
	m := passageField(0, 2)
	m.Cells[47].Objective, m.Cells[47].Owner = true, "red"
	m.Units[2].Kind = "cavalry"
	s := New(m)
	issue(t, s, 0, 1)
	activate(t, s, "waypoint", 9)
	issue(t, s, 2, 8)
	advance(t, s, 25)
	if s.Units[2].At != 1 || !slices.Equal(s.Units[0].Path, []int{1}) || !slices.Equal(s.Units[0].Waypoints, []int{9}) || len(marchStops(s)) != 0 {
		t.Fatal("False stop during temporary obstruction")
	}
	advance(t, s, 28)
	if s.Units[0].At != 9 || len(marchStops(s)) != 0 {
		t.Fatal("Temporary obstruction did not clear")
	}
}

func TestMarchStopInvalidAndLegacy(t *testing.T) {
	s := stoppedMarch(t, "blue", false, nil)
	good := marchStops(s)[0]
	off, river, origin := -1, 7, 1
	s.Cells[river].Terrain = "river"
	for i, edit := range []func(*Event){
		func(e *Event) { e.Audience = "" },
		func(e *Event) { e.Audience = "private" },
		func(e *Event) { e.Audience = "red" },
		func(e *Event) { e.UnitID = "" },
		func(e *Event) { e.UnitID = "r" },
		func(e *Event) { e.UnitID = "unknown" },
		func(e *Event) { e.UnitID = "contact:0" },
		func(e *Event) { e.At = nil },
		func(e *Event) { e.At = &off },
		func(e *Event) { e.At = &river },
		func(e *Event) { e.From = &origin },
		func(e *Event) { e.Calc = "invalid" },
	} {
		bad := good
		edit(&bad)
		s.Events = []Event{bad}
		if ValidateState(s) == nil {
			t.Fatalf("Accepted invalid stop %d", i)
		}
		for _, side := range []string{"blue", "red", "viewer"} {
			if len(marchStops(s.ViewFor(side))) > 0 {
				t.Fatalf("Exposed invalid stop %d", i)
			}
		}
	}
	good.Category, good.UnitID = "", ""
	s.Events = []Event{good}
	if err := ValidateState(s); err != nil {
		t.Fatal(err)
	}
	got := s.ViewFor("blue").Events
	if len(got) != 1 || got[0].Text != good.Text || got[0].Category != "" || got[0].UnitID != "" {
		t.Fatal("Reclassified legacy event")
	}
}

func TestMarchStopAfterDeath(t *testing.T) {
	s := stoppedMarch(t, "blue", false, nil)
	// 停军后同一部队在该格阵亡，火力明细与停军事件共用一个历史编号。
	s.Units[0].HP = 1
	s.Units[1].At = 8
	s.UpdateIntel()
	advance(t, s, 5)
	if slices.ContainsFunc(s.Units, func(u Unit) bool { return u.ID == "b" }) {
		t.Fatal("Expected casualty")
	}
	if got := marchStops(s.ViewFor("blue")); len(got) != 1 || got[0].UnitID != "b" || *got[0].At != 0 {
		t.Fatal("Missing historical stop")
	}
	if len(marchStops(s.ViewFor("red"))) != 0 {
		t.Fatal("Historical stop leaked")
	}
	for i := range s.Events {
		if s.Events[i].Category == "march-stop" {
			s.Events[i].UnitID = "unknown"
		}
	}
	if ValidateState(s) == nil {
		t.Fatal("Historical identity limit bypassed")
	}
}
