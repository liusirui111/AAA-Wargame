package engine

import (
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"testing"
)

func creditLane(t *testing.T, leave int, guards ...int) *State {
	t.Helper()
	m := transitLane(guards...)
	m.Units[2].Kind = "cavalry"
	m.Cells[8].Terrain = "plain"
	s := New(m)
	issue(t, s, 0, len(guards)+1)
	advance(t, s, leave-14)
	issue(t, s, 2, 8)
	advance(t, s, 14)
	if s.Units[2].At != 8 || s.Minute != leave {
		t.Fatal("Guard failed to depart")
	}
	return s
}

func TestTransitCreditTiming(t *testing.T) {
	for _, leave := range []int{14, 23, 24, 25, 32, 47, 48} {
		t.Run(fmt.Sprint(leave), func(t *testing.T) {
			s := creditLane(t, leave, 1)
			if leave < 48 && s.Units[0].At != 0 {
				t.Fatal("Entered the vacated cell on departure minute")
			}
			var saved State
			raw := intelJSON(t, s)
			if err := json.Unmarshal([]byte(raw), &saved); err != nil {
				t.Fatal(err)
			}
			if err := ValidateState(&saved); err != nil {
				t.Fatal(err)
			}
			for _, v := range []*State{s, &saved} {
				for v.Minute < 48 {
					if v.Units[0].At == 2 {
						t.Fatalf("Early arrival at %d", v.Minute)
					}
					advance(t, v, 1)
				}
				u := v.Units[0]
				if u.At != 2 || u.Progress != 0 || len(u.Path) != 0 || u.Supply != 98 {
					t.Fatalf("Expected arrival at 48: at=%d progress=%f supply=%d", u.At, u.Progress, u.Supply)
				}
			}
			if intelJSON(t, s) != intelJSON(t, &saved) {
				t.Fatal("Save changed arrival")
			}
		})
	}
}

func TestTransitCreditLong(t *testing.T) {
	for _, leave := range []int{32, 47, 71, 95, 119} {
		t.Run(fmt.Sprint(leave), func(t *testing.T) {
			s := creditLane(t, leave, 1, 2, 3, 4)
			if s.Units[0].At != 0 {
				t.Fatal("Moved into the guard")
			}
			advance(t, s, 119-leave)
			if s.Units[0].At == 5 {
				t.Fatal("Early exit")
			}
			advance(t, s, 1)
			u := s.Units[0]
			if u.At != 5 || u.Supply != 95 {
				t.Fatalf("Wrong long crossing at 120: at=%d supply=%d", u.At, u.Supply)
			}
		})
	}
}

func TestTransitCreditChange(t *testing.T) {
	s := creditLane(t, 32, 1)
	s.Cells[9].Terrain = "hill"
	issue(t, s, 0, 9)
	if !slices.Equal(s.Units[0].Path, []int{1, 9}) {
		t.Fatal("Unexpected diversion")
	}
	advance(t, s, 47)
	if s.Units[0].At == 9 {
		t.Fatal("Unrelated credit applied to hill")
	}
	advance(t, s, 1)
	if s.Units[0].At != 9 || s.Units[0].Supply != 98 {
		t.Fatal("Lost progress on shared first step")
	}
	s = creditLane(t, 32, 1)
	if err := s.Order("blue", "b", -1); err != nil {
		t.Fatal(err)
	}
	issue(t, s, 0, 2)
	advance(t, s, 47)
	if s.Units[0].At == 2 {
		t.Fatal("Stopped route retained credit")
	}
	advance(t, s, 1)
	if s.Units[0].At != 2 {
		t.Fatal("Restarted march failed")
	}
	s = creditLane(t, 32, 1)
	issue(t, s, 0, 2)
	advance(t, s, 16)
	if s.Units[0].At != 2 {
		t.Fatal("Repeated identical order lost progress")
	}
}

func TestTransitCreditContact(t *testing.T) {
	s := creditLane(t, 47, 1)
	s.Units[1].At = 2
	advance(t, s, 1)
	if u := s.Units[0]; u.At != 1 || !u.Fighting || u.Progress != 0 || u.Supply != 99 {
		t.Fatalf("Passed enemy: %+v", u)
	}
	s.Units[1].At = 47
	advance(t, s, 23)
	if s.Units[0].At == 2 {
		t.Fatal("Carried credit through contact")
	}
	advance(t, s, 1)
	if s.Units[0].At != 2 {
		t.Fatal("Did not resume")
	}
	for _, side := range []string{"blue", "red"} {
		if strings.Contains(intelJSON(t, s.ViewFor(side)), "transitCredit") {
			t.Fatal("Unexpected internal field")
		}
	}
}
