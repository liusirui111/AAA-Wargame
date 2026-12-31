package engine

import (
	"encoding/json"
	"reflect"
	"slices"
	"testing"
)

func groupField03() *State {
	m := testBoard()
	u := m.Units[0]
	u.ID, u.At = "b2", 8
	m.Units = append(m.Units, u)
	return New(m)
}

func TestGroupMarchKnownRoutes(t *testing.T) {
	s := groupField03()
	issue(t, s, 0, 1)
	if err := s.Tactic("blue", "b", "waypoint", 2); err != nil {
		t.Fatal(err)
	}
	before, _ := json.Marshal(s)
	p, err := s.PreviewGroupMarch("blue", []string{"b2", "b"}, 26)
	if err != nil {
		t.Fatal(err)
	}
	after, _ := json.Marshal(s)
	if !slices.Equal(before, after) || p.Stops()[0].At != 26 || p.Stops()[1].At == 26 {
		t.Fatal("Preview changed state or destinations")
	}
	advance(t, s, 1)
	if err = s.CommitGroupMarch("blue", p); err != nil {
		t.Fatal(err)
	}
	if len(s.Armies) != 0 {
		t.Fatal("Unexpected army")
	}
	for i, stop := range p.Stops() {
		u, _ := s.commanded("blue", stop.UnitID)
		if !slices.Equal(u.Path, p.routes[i]) || len(u.Waypoints) != 0 || u.Path[len(u.Path)-1] != stop.At {
			t.Fatal("Unexpected committed route")
		}
	}
}

func TestGroupMarchFogAndRegions(t *testing.T) {
	s := groupField03()
	ids := []string{"b", "b2"}
	p, err := s.PreviewGroupMarch("blue", ids, 47)
	if err != nil || s.KnownOccupancy("blue")[47] != 0 || p.Stops()[0].At != 47 {
		t.Fatal("Hidden destination leaked")
	}
	s.Units[1].At = 46
	q, err := s.PreviewGroupMarch("blue", ids, 47)
	if err != nil || !reflect.DeepEqual(p, q) {
		t.Fatal("Hidden movement changed preview")
	}
	if err = s.CommitGroupMarch("blue", p); err != nil {
		t.Fatal(err)
	}
	s = groupField03()
	for at := 2; at < 48; at += 8 {
		s.Cells[at].Terrain = "river"
	}
	p, err = s.PreviewGroupMarch("blue", ids, 3)
	if err != nil {
		t.Fatal(err)
	}
	for _, stop := range p.Stops() {
		if stop.At%8 >= 2 || s.distance(3, stop.At) > 5 {
			t.Fatal("Unreachable or distant slot")
		}
	}
	if _, err = s.PreviewGroupMarch("blue", ids, 7); err == nil || err.Error() != "Insufficient destinations" {
		t.Fatal("Exceeded radius")
	}
	s.Cells[2].Terrain = "bridge"
	if err = s.CommitGroupMarch("blue", p); err == nil {
		t.Fatal("Changed crossing accepted")
	}
}

func TestGroupMarchRejected(t *testing.T) {
	for _, change := range []string{"army", "fight", "regroup", "rout", "stance", "queue", "cross"} {
		t.Run(change, func(t *testing.T) {
			s := groupField03()
			issue(t, s, 2, 9)
			ids := []string{"b", "b2"}
			p, err := s.PreviewGroupMarch("blue", ids, 26)
			if err != nil {
				t.Fatal(err)
			}
			u := &s.Units[2]
			switch change {
			case "army":
				s.Armies = []Army{{Side: "blue", ID: 1, Members: []string{"b2"}}}
			case "fight":
				u.Fighting = true
			case "regroup":
				u.RegroupUntil = 50
			case "rout":
				u.Routed = true
			case "stance":
				u.Stance = "dig"
			case "queue":
				u.Waypoints = []int{10}
			case "cross":
				advance(t, s, 24)
			}
			before, _ := json.Marshal(s)
			if err = s.CommitGroupMarch("blue", p); err == nil || err.Error() != "Preview changed" {
				t.Fatal("Stale plan accepted")
			}
			after, _ := json.Marshal(s)
			if !slices.Equal(before, after) {
				t.Fatal("Partial order")
			}
		})
	}
}

func TestGroupMarchLimit(t *testing.T) {
	m := Scenario{Name: "满编行军", Width: 20, Height: 20, Cells: make([]Cell, 400)}
	for i := range m.Cells {
		m.Cells[i].Terrain = "plain"
	}
	ids := make([]string, 64)
	for i := range ids {
		u := testBoard().Units[0]
		u.ID = "b" + string(rune('A'+i/26)) + string(rune('A'+i%26))
		u.At = i
		ids[i] = u.ID
		m.Units = append(m.Units, u)
	}
	s := New(m)
	if _, err := s.PreviewGroupMarch("blue", append(ids, "extra"), 210); err == nil {
		t.Fatal("Oversized batch accepted")
	}
	p, err := s.PreviewGroupMarch("blue", ids, 210)
	if err != nil {
		t.Fatal(err)
	}
	seen := map[int]bool{}
	for _, stop := range p.Stops() {
		if seen[stop.At] || stop.At < 64 || s.distance(210, stop.At) > 5 {
			t.Fatal("Invalid destination")
		}
		seen[stop.At] = true
	}
	if len(seen) != 64 {
		t.Fatal("Incomplete selection")
	}
	if err = s.CommitGroupMarch("blue", p); err != nil {
		t.Fatal(err)
	}
}
