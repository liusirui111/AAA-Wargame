package engine

import (
	"strings"
	"testing"
)

// 三支友军同时转出，剩余一分钟恰好够到原出口。
func TestTransitCreditSuccessiveExits(t *testing.T) {
	for _, enemy := range []bool{false, true} {
		m := transitLane(1, 2, 3)
		for at := 8; at <= 10; at++ {
			m.Cells[at].Terrain = "plain"
		}
		s := New(m)
		issue(t, s, 0, 4)
		activate(t, s, "waypoint", 5)
		advance(t, s, 71)
		for i := 2; i <= 4; i++ {
			issue(t, s, i, 6+i)
		}
		advance(t, s, 24)
		if u := s.Units[0]; u.At != 0 || u.TransitCredit != 71 || u.Supply != 100 {
			t.Fatalf("Wrong pending credit: %+v", u)
		}
		if enemy {
			s.Units[1].At = 3
		}
		advance(t, s, 1)
		u := s.Units[0]
		if enemy {
			if u.At != 2 || !u.Fighting || u.Supply != 98 || u.Progress != 0 || u.TransitCredit != 0 {
				t.Fatalf("Moved through contact: %+v", u)
			}
			continue
		}
		if u.At != 4 || u.Supply != 96 || u.Progress != 0 || u.TransitCredit != 0 || len(u.Path) != 1 || u.Path[0] != 5 {
			t.Fatalf("Wrong crossing or lost waypoint: %+v", u)
		}
		advance(t, s, 23)
		if s.Units[0].At != 4 {
			t.Fatal("Unearned advance to waypoint")
		}
		advance(t, s, 1)
		if s.Units[0].At != 5 || s.Units[0].Supply != 95 {
			t.Fatal("Wrong final arrival")
		}
	}
}

func TestTransitCreditBlockedExit(t *testing.T) {
	s := creditLane(t, 47, 1)
	s.Units[2].At = 2
	advance(t, s, 1)
	if u := s.Units[0]; u.At != 1 || u.Progress != 0 || u.Supply != 99 || u.TransitCredit != 0 {
		t.Fatalf("Crossed held exit: %+v", u)
	}
	s.Units[2].At = 8
	advance(t, s, 23)
	if s.Units[0].At != 1 {
		t.Fatal("Reused blocked credit")
	}
	advance(t, s, 1)
	if s.Units[0].At != 2 || s.Units[0].Supply != 98 {
		t.Fatal("Failed to resume after obstruction")
	}

	s = creditLane(t, 47, 1)
	u := &s.Units[0]
	u.At = 1
	u.follow([]int{2})
	occupied := s.occupancy()
	claimed := map[int]int{2: 3}
	s.continueTransit(u, 0, 24, occupied, claimed)
	if u.At != 1 || u.Progress != 0 || claimed[2] != 3 || u.Supply != 100 {
		t.Fatalf("Crossed same-tick claim: %+v", u)
	}
}

func TestTransitCreditIsolation(t *testing.T) {
	s := creditLane(t, 32, 1)
	u := &s.Units[0]
	if u.TransitCredit != 8 || u.Progress != 1 {
		t.Fatal("Expected eight earned minutes")
	}
	for _, side := range []string{"blue", "red"} {
		if strings.Contains(intelJSON(t, s.ViewFor(side)), "transitCredit") {
			t.Fatal("Internal credit exposed")
		}
	}
	if u.TransitCredit != 8 || ValidateState(s) != nil {
		t.Fatal("Invalid state after projection")
	}
	for _, invalid := range []int{-1, 9, 24, 1 << 30} {
		u.TransitCredit = invalid
		if ValidateState(s) == nil {
			t.Fatalf("Invalid saved credit accepted: %d", invalid)
		}
	}
	u.TransitCredit = 8
	u.Progress = 0.5
	if ValidateState(s) == nil {
		t.Fatal("Credit before first leg complete")
	}
	m := transitLane(1)
	m.Units[0].TransitCredit = 1
	if Validate(m) == nil {
		t.Fatal("Unearned scenario credit")
	}
}

func TestTransitCreditTerrain(t *testing.T) {
	m := transitLane(1)
	m.Cells[1].Terrain, m.Cells[2].Terrain, m.Cells[8].Terrain = "bridge", "hill", "plain"
	m.Cells[0].Road, m.Cells[1].Road = true, true
	s := New(m)
	issue(t, s, 0, 2)
	advance(t, s, 23)
	issue(t, s, 2, 8)
	advance(t, s, 24)
	if u := s.Units[0]; u.At != 0 || u.TransitCredit != 31 {
		t.Fatalf("Wrong bridge credit: %+v", u)
	}
	advance(t, s, 1)
	if u := s.Units[0]; u.At != 1 || u.Progress != 32.0/48 || u.Supply != 99 {
		t.Fatalf("Wrong hill progress: %+v", u)
	}
	advance(t, s, 15)
	if s.Units[0].At != 1 {
		t.Fatal("Early hill arrival")
	}
	advance(t, s, 1)
	if s.Units[0].At != 2 || s.Units[0].Supply != 98 {
		t.Fatal("Wrong mixed-terrain arrival")
	}
}

func TestTransitCreditExtendOriginalPath(t *testing.T) {
	s := creditLane(t, 32, 1)
	issue(t, s, 0, 3)
	if u := s.Units[0]; u.TransitCredit != 8 || len(u.Path) != 3 || u.Path[0] != 1 || u.Path[1] != 2 {
		t.Fatalf("Lost paid common prefix: %+v", u)
	}
	advance(t, s, 39)
	if s.Units[0].At != 2 {
		t.Fatal("Wrong position before extended destination")
	}
	advance(t, s, 1)
	if s.Units[0].At != 3 || s.Units[0].Supply != 97 {
		t.Fatal("Wrong arrival on extended path")
	}
}

func TestTransitCreditShortenAndTurn(t *testing.T) {
	s := creditLane(t, 71, 1, 2)
	s.Cells[10].Terrain = "hill"
	issue(t, s, 0, 10)
	if u := s.Units[0]; u.TransitCredit != 24 || len(u.Path) != 3 || u.Path[0] != 1 || u.Path[1] != 2 || u.Path[2] != 10 {
		t.Fatalf("Wrong partial credit: %+v", u)
	}
	advance(t, s, 47)
	if s.Units[0].At != 1 {
		t.Fatal("Credit transferred beyond the turn")
	}
	advance(t, s, 1)
	if s.Units[0].At != 10 || s.Units[0].Supply != 97 {
		t.Fatal("Wrong arrival after turn")
	}
}

func TestTransitCreditCommonRoute(t *testing.T) {
	for _, tc := range []struct {
		name                         string
		guards                       []int
		leave, goal, credit, arrival int
	}{
		{"extend", []int{1}, 47, 3, 23, 72},
		{"new-third", []int{1, 2}, 71, 10, 24, 95},
	} {
		t.Run(tc.name, func(t *testing.T) {
			m := transitLane(tc.guards...)
			for i := 8; i <= 10; i++ {
				m.Cells[i].Terrain = "plain"
			}
			for i := 2; i < len(m.Units); i++ {
				m.Units[i].Kind = "cavalry"
			}
			s := New(m)
			issue(t, s, 0, len(tc.guards)+1)
			advance(t, s, tc.leave-14)
			for i := 2; i < len(m.Units); i++ {
				issue(t, s, i, 6+i)
			}
			advance(t, s, 14)
			if u := s.Units[0]; u.At != 0 || u.TransitCredit != tc.leave-24 || u.Supply != 100 {
				t.Fatalf("Wrong pre-order progress: %+v", u)
			}
			issue(t, s, 0, tc.goal)
			if u := s.Units[0]; len(u.Path) != 3 || u.Path[0] != 1 || u.Path[1] != 2 || u.Path[2] != tc.goal || u.TransitCredit != tc.credit {
				t.Fatalf("Wrong retained minutes: %+v", u)
			}
			if err := ValidateState(s); err != nil {
				t.Fatal(err)
			}
			advance(t, s, 1)
			if u := s.Units[0]; u.At != 2 || u.Supply != 98 || u.Progress != float64(tc.credit+1-24)/24 || u.TransitCredit != 0 {
				t.Fatalf("Wrong progress after shared cells: %+v", u)
			}
			advance(t, s, tc.arrival-s.Minute-1)
			if s.Units[0].At != 2 {
				t.Fatal("Early arrival")
			}
			advance(t, s, 1)
			if u := s.Units[0]; u.At != tc.goal || u.Supply != 97 || len(u.Path) != 0 || u.Progress != 0 {
				t.Fatalf("Wrong arrival at minute %d: %+v", s.Minute, u)
			}
		})
	}
}
