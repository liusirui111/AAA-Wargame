package engine

import (
	"bytes"
	"encoding/json"
	"reflect"
	"slices"
	"strings"
	"testing"
)

func setBatchRally(t *testing.T, s *State, town, until, at int) {
	t.Helper()
	if err := s.SetRally("blue", town, until, &at); err != nil {
		t.Fatal(err)
	}
	if err := ValidateState(s); err != nil {
		t.Fatal(err)
	}
}

func TestRallyBatchAndStorage(t *testing.T) {
	m := musterBoard()
	m.Units[0].At = 16
	m.Cells[6].Terrain = "river"
	s := New(m)
	startMuster(t, s, "blue", 1)
	legacy, err := json.Marshal(s)
	if err != nil || bytes.Contains(legacy, []byte(`"rallyAt"`)) {
		t.Fatal("Unexpected legacy rally field")
	}
	var old State
	if json.Unmarshal(legacy, &old) != nil || ValidateState(&old) != nil || old.Musters[0].RallyAt != nil {
		t.Fatal("Legacy training save was not accepted")
	}
	enemy := s.ViewFor("red")
	at := 0
	if err := s.SetRally("blue", 1, 45, &at); err != nil {
		t.Fatal(err)
	}
	at = 7
	view := s.ViewFor("blue")
	if view.Musters[0].RallyAt == nil || *view.Musters[0].RallyAt != 0 || !reflect.DeepEqual(enemy, s.ViewFor("red")) {
		t.Fatal("Rally order leaked or lost hex zero")
	}
	*view.Musters[0].RallyAt = 4
	raw, err := json.Marshal(s)
	if err != nil || !bytes.Contains(raw, []byte(`"rallyAt":0`)) {
		t.Fatal("Rally point was aliased or omitted")
	}
	var restored State
	if json.Unmarshal(raw, &restored) != nil || ValidateState(&restored) != nil || !reflect.DeepEqual(restored.Musters, s.Musters) {
		t.Fatal("Rally point did not survive restart")
	}
	for _, bad := range []int{-1, 6, 48} {
		restored.Musters[0].RallyAt = &bad
		if ValidateState(&restored) == nil {
			t.Fatalf("Invalid saved rally accepted: %d", bad)
		}
		rejectArmyMutation(t, s, "Invalid rally point", func() error { return s.SetRally("blue", 1, 45, &bad) })
	}
	rejectArmyMutation(t, s, "Not your town", func() error { return s.SetRally("red", 1, 45, &at) })
	rejectArmyMutation(t, s, "Training changed", func() error { return s.SetRally("blue", 1, 46, nil) })
	advance(t, s, 45)
	u := s.Units[2]
	if u.At != 1 || !slices.Equal(u.Path, []int{0}) || s.Musters[0] != (Muster{Side: "blue", At: 1, ReadyAt: 180}) {
		t.Fatalf("Incorrect deployment or cooldown: %+v, %+v", u, s.Musters)
	}
	if err := ValidateState(s); err != nil {
		t.Fatal(err)
	}
	s.Musters[0].RallyAt = &at
	if ValidateState(s) == nil {
		t.Fatal("Cooldown retained a rally point")
	}
	s.Musters[0].RallyAt = nil
	rejectArmyMutation(t, s, "Training changed", func() error { return s.SetRally("blue", 1, 45, &at) })
	advance(t, s, 135)
	startMuster(t, s, "blue", 1)
	if s.Musters[0].RallyAt != nil {
		t.Fatal("New batch inherited previous rally")
	}
	setBatchRally(t, s, 1, 225, 2)
	rejectArmyMutation(t, s, "Training changed", func() error { return s.SetRally("blue", 1, 45, nil) })
	s.Winner = "blue"
	if s.ViewFor("red").Musters[0].RallyAt != nil {
		t.Fatal("Final map exposed an opposing rally")
	}
}

func TestRallyDeploymentVisibility(t *testing.T) {
	for _, tc := range []struct {
		name               string
		enemy, destination int
		message            string
	}{
		{"already there", 47, 1, "已在集结点"},
		{"friendly", 47, 0, "已被占用"},
		{"visible enemy", 9, 9, "已被占用"},
		{"no route", 47, 7, "暂无通往"},
		{"hidden enemy", 7, 7, "已向集结点"},
		{"empty", 47, 7, "已向集结点"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			m := musterBoard()
			m.Units[1].At = tc.enemy
			if tc.name == "no route" {
				m.neighbors(7, func(i int) { m.Cells[i].Terrain = "river" })
			}
			s := New(m)
			startMuster(t, s, "blue", 1)
			setBatchRally(t, s, 1, 45, tc.destination)
			s.Minute = 45
			s.resolveMusters()
			u := &s.Units[2]
			last := s.Events[len(s.Events)-1]
			if u.At != 1 || last.Category != "recruit" || last.Audience != "blue" || !strings.Contains(last.Text, tc.message) {
				t.Fatalf("Incorrect rally result: %+v", last)
			}
			if tc.name == "hidden enemy" || tc.name == "empty" {
				if s.Vision("blue")[7] || !slices.Equal(u.Path, []int{2, 3, 4, 5, 6, 7}) {
					t.Fatalf("Hidden occupancy affected rally: %v", u.Path)
				}
			} else if len(u.Path) != 0 {
				t.Fatal("Stationary reinforcement received a route")
			}
			checkReportLocations(t, s, "red", "recruit")
		})
	}
}

func TestRallyDelayedAndCaptured(t *testing.T) {
	m := musterBoard()
	m.Cells[0] = Cell{Terrain: "town", Objective: true, Owner: "blue"}
	m.Cells[1].Owner = "red"
	m.Cells[8].Terrain = "river"
	s := New(m)
	startMuster(t, s, "blue", 0)
	setBatchRally(t, s, 0, 45, 3)
	advance(t, s, 181)
	if err := s.SetRally("blue", 0, 45, nil); err != nil || s.Musters[0].RallyAt != nil {
		t.Fatalf("Blocked batch cannot clear rally: %v", err)
	}
	setBatchRally(t, s, 0, 45, 16)
	s.Cells[8].Terrain = "plain"
	s.Step("")
	if len(s.Musters) != 0 || s.Units[2].At != 8 || !slices.Equal(s.Units[2].Path, []int{16}) {
		t.Fatal("Waiting batch lost its rally or changed its spawn position")
	}
	s = New(musterBoard())
	startMuster(t, s, "blue", 3)
	setBatchRally(t, s, 3, 45, 8)
	s.Units[1].At = 3
	s.Step("")
	if len(s.Musters) != 0 || len(s.Units) != 2 {
		t.Fatal("Captured town retained rally or reinforcement")
	}
}

func TestRallySimultaneousBatches(t *testing.T) {
	for _, order := range [][]int{{1, 2}, {2, 1}} {
		s := New(musterBoard())
		for _, town := range order {
			startMuster(t, s, "blue", town)
			setBatchRally(t, s, town, 45, 3-town)
		}
		s.Minute = 45
		intel, _ := json.Marshal(s.Intel)
		s.resolveMusters()
		after, _ := json.Marshal(s.Intel)
		if len(s.Units) != 4 || len(s.Units[2].Path)+len(s.Units[3].Path) != 0 || !bytes.Equal(intel, after) {
			t.Fatal("Rally depended on deployment order or refreshed intelligence")
		}
	}
}
