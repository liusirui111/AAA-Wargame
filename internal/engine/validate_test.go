package engine

import (
	"encoding/json"
	"fmt"
	"math"
	"slices"
	"strings"
	"testing"
	"unicode"
)

func wideField(width, height int) Scenario {
	m := testBoard()
	m.Width, m.Height = width, height
	m.Cells = make([]Cell, width*height)
	for i := range m.Cells {
		m.Cells[i].Terrain = "plain"
	}
	m.Units[1].At = len(m.Cells) - 1
	for _, u := range m.Units {
		m.Cells[u.At].Objective = true
		m.Cells[u.At].Owner = u.Side
	}
	return m
}

func TestLargeMapLimits(t *testing.T) {
	for _, size := range [][2]int{{97, 64}, {96, 65}, {7, 64}, {96, 5}} {
		m := wideField(size[0], size[1])
		if Validate(m) == nil || ValidateState(&State{Scenario: m}) == nil {
			t.Fatalf("Accepted invalid dimensions %v with matching cells", size)
		}
	}
	for _, size := range [][2]int{{40, 30}, {84, 54}, {96, 64}} {
		t.Run(fmt.Sprintf("%dx%d", size[0], size[1]), func(t *testing.T) {
			m := wideField(size[0], size[1])
			bank := m.Height / 2 * m.Width
			bridge := bank + m.Width - 1
			for i := bank; i < bridge; i++ {
				m.Cells[i].Terrain = "river"
			}
			m.Cells[bridge].Terrain = "bridge"
			if err := Validate(m); err != nil {
				t.Fatal(err)
			}
			s := New(m)
			destination := len(m.Cells) - m.Width
			issue(t, s, 0, destination)
			path := s.Units[0].Path
			if len(path) < m.Width || path[len(path)-1] != destination || !slices.Contains(path, bridge) {
				t.Fatalf("Route missed far crossing at %d", bridge)
			}
			advance(t, s, 23)
			raw, err := json.Marshal(s)
			if err != nil {
				t.Fatal(err)
			}
			var saved State
			if err = json.Unmarshal(raw, &saved); err != nil {
				t.Fatal(err)
			}
			if err = ValidateState(&saved); err != nil {
				t.Fatal(err)
			}
			advance(t, &saved, 1)
			if saved.Units[0].At != path[0] || saved.Units[0].CutOff || len(saved.ViewFor("red").Visible) != len(m.Cells) {
				t.Fatal("Incorrect march, supply or vision after reload")
			}
			saved.Units[0].Path[0] = len(m.Cells)
			if ValidateState(&saved) == nil {
				t.Fatal("Accepted out-of-range waypoint")
			}
		})
	}
}

func BenchmarkLargeMap(b *testing.B) {
	m := wideField(96, 64)
	for i := 1; i < 32; i++ {
		for _, base := range m.Units[:2] {
			u := base
			u.ID = fmt.Sprintf("%s%d", base.Side, i)
			if base.Side == "blue" {
				u.At += i * m.Width
			} else {
				u.At -= i * m.Width
			}
			m.Units = append(m.Units, u)
		}
	}
	s := New(m)
	for i, u := range s.Units {
		target := (u.At/m.Width)*m.Width + 47 + i%2
		if err := s.Order(u.Side, u.ID, target); err != nil {
			b.Fatal(err)
		}
	}
	b.Run("validate", func(b *testing.B) {
		for b.Loop() {
			if err := ValidateState(s); err != nil {
				b.Fatal(err)
			}
		}
	})
	b.Run("route", func(b *testing.B) {
		for b.Loop() {
			if err := s.Order("blue", "b", len(s.Cells)-2); err != nil {
				b.Fatal(err)
			}
		}
	})
	b.Run("step", func(b *testing.B) {
		for b.Loop() {
			s.Step("")
		}
	})
}

func TestScenarioValidation(t *testing.T) {
	m := testBoard()
	m.Name = strings.Repeat("地", 32)
	m.Cells[27].Name = strings.Repeat("城", 20)
	m.Units[0].Name = strings.Repeat("军", 24)
	m.Units[0].ID = strings.Repeat("a0-_", 12)
	if err := Validate(m); err != nil {
		t.Fatal(err)
	}
	cases := []struct {
		name  string
		alter func(*Scenario)
	}{
		{"empty-name", func(m *Scenario) { m.Name = "   " }},
		{"long-name", func(m *Scenario) { m.Name = strings.Repeat("地", 33) }},
		{"control", func(m *Scenario) { m.Name = "map\nname" }},
		{"small-width", func(m *Scenario) { m.Width = 7 }},
		{"small-height", func(m *Scenario) { m.Height = 5 }},
		{"large-width", func(m *Scenario) { m.Width = 97 }},
		{"large-height", func(m *Scenario) { m.Height = 65 }},
		{"wrong-cell-count", func(m *Scenario) { m.Cells = m.Cells[:47] }},
		{"unknown-terrain", func(m *Scenario) { m.Cells[0].Terrain = "lake" }},
		{"long-place", func(m *Scenario) { m.Cells[1].Name = strings.Repeat("城", 21) }},
		{"wrong-owner", func(m *Scenario) { m.Cells[27].Owner = "green" }},
		{"owned-plain", func(m *Scenario) { m.Cells[1].Owner = "red" }},
		{"road-on-water", func(m *Scenario) { m.Cells[3] = Cell{Terrain: "river", Road: true} }},
		{"objective-on-water", func(m *Scenario) { m.Cells[27].Terrain = "river" }},
		{"no-objective", func(m *Scenario) { m.Cells[27].Objective = false }},
		{"no-units", func(m *Scenario) { m.Units = nil }},
		{"one-side", func(m *Scenario) { m.Units[1].Side = "blue" }},
		{"bad-side", func(m *Scenario) { m.Units[1].Side = "green" }},
		{"bad-kind", func(m *Scenario) { m.Units[1].Kind = "tank" }},
		{"nameless-unit", func(m *Scenario) { m.Units[0].Name = "" }},
		{"long-unit-name", func(m *Scenario) { m.Units[0].Name = strings.Repeat("军", 25) }},
		{"empty-id", func(m *Scenario) { m.Units[0].ID = "" }},
		{"non-ascii-id", func(m *Scenario) { m.Units[0].ID = "甲" }},
		{"bad-separator", func(m *Scenario) { m.Units[0].ID = "a/b" }},
		{"long-id", func(m *Scenario) { m.Units[0].ID = strings.Repeat("a", 49) }},
		{"duplicate-id", func(m *Scenario) { m.Units[1].ID = m.Units[0].ID }},
		{"negative-at", func(m *Scenario) { m.Units[0].At = -1 }},
		{"overflow-at", func(m *Scenario) { m.Units[0].At = math.MaxInt }},
		{"occupied", func(m *Scenario) { m.Units[0].At = 47 }},
		{"on-water", func(m *Scenario) { m.Cells[0].Terrain = "river" }},
		{"low-hp", func(m *Scenario) { m.Units[1].HP = 99 }},
		{"low-morale", func(m *Scenario) { m.Units[1].Morale = 90 }},
		{"low-supply", func(m *Scenario) { m.Units[1].Supply = 99 }},
		{"fighting", func(m *Scenario) { m.Units[1].Fighting = true }},
		{"marching", func(m *Scenario) { m.Units[0].Path = []int{1} }},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			m := testBoard()
			tc.alter(&m)
			if err := Validate(m); err == nil || strings.IndexFunc(err.Error(), func(r rune) bool { return r > unicode.MaxASCII }) != -1 {
				t.Fatalf("Expected rejection in English, got %v", err)
			}
		})
	}
}

func TestConnectivityAndCapacity(t *testing.T) {
	m := testBoard()
	for i := 16; i < 24; i++ {
		m.Cells[i].Terrain = "river"
	}
	if err := Validate(m); err == nil {
		t.Fatal("Disconnected armies accepted")
	}
	m.Units[1].At = 7
	if err := Validate(m); err == nil {
		t.Fatal("Isolated objective accepted")
	}
	m.Cells[20].Terrain = "bridge"
	if err := Validate(m); err != nil {
		t.Fatal(err)
	}
	m.Width, m.Height = 96, 64
	m.Cells = make([]Cell, m.Width*m.Height)
	for i := range m.Cells {
		m.Cells[i].Terrain = "plain"
	}
	m.Cells[len(m.Cells)-1].Objective = true
	m.Units = nil
	for i := range 65 {
		u := Unit{ID: fmt.Sprintf("u%d", i), Name: "步兵", Side: "blue", Kind: "infantry", At: i, HP: 100, Morale: 100, Supply: 100}
		if i%2 == 1 {
			u.Side = "red"
		}
		m.Units = append(m.Units, u)
	}
	if err := Validate(m); err == nil {
		t.Fatal("More than 64 units accepted")
	}
	m.Units = m.Units[:64]
	if err := Validate(m); err != nil {
		t.Fatal(err)
	}
	s := New(m)
	advance(t, s, 150)
	counts := map[string]int{}
	for _, e := range s.Events {
		counts[e.Audience]++
	}
	if counts["blue"] != eventLimit || counts["red"] != eventLimit || counts[""] != 1 {
		t.Fatalf("Unexpected event retention: %v", counts)
	}
}

func TestStateValidation(t *testing.T) {
	if ValidateState(nil) == nil {
		t.Fatal("Nil save accepted")
	}
	cases := []struct {
		name  string
		alter func(*State)
	}{
		{"missing-units", func(s *State) { s.Units = nil }},
		{"not-alive", func(s *State) { s.Units[0].HP = 0 }},
		{"bad-supply", func(s *State) { s.Units[0].Supply = 101 }},
		{"bad-morale", func(s *State) { s.Units[0].Morale = -1 }},
		{"bad-progress", func(s *State) { s.Units[0].Progress = 1.1 }},
		{"nan-progress", func(s *State) { s.Units[0].Progress = math.NaN() }},
		{"progress-without-path", func(s *State) { s.Units[1].Progress = 0.3 }},
		{"path-too-long", func(s *State) { s.Units[0].Path = make([]int, len(s.Cells)) }},
		{"off-map", func(s *State) { s.Units[0].Path = []int{math.MaxInt} }},
		{"water", func(s *State) { s.Cells[1].Terrain = "river" }},
		{"non-adjacent-step", func(s *State) { s.Units[0].Path = []int{2} }},
		{"cycle", func(s *State) { s.Units[0].Path = []int{1, 0} }},
		{"owner-mismatch", func(s *State) { s.Cells[0].Objective = true }},
		{"negative-clock", func(s *State) { s.Minute = -1 }},
		{"bad-hold", func(s *State) { s.HoldSide = "red" }},
		{"missing-leader", func(s *State) { s.HoldMinutes = 1 }},
		{"long-hold", func(s *State) { s.HoldMinutes = 121 }},
		{"winner", func(s *State) { s.Winner = "blue" }},
		{"empty-event", func(s *State) { s.Events[0].Text = " " }},
		{"bad-timestamp", func(s *State) { s.Events[0].Minute = s.Minute + 1 }},
		{"events-out-of-order", func(s *State) { s.Events = []Event{{Minute: 2, Text: "出发"}, {Minute: 1, Text: "集结"}} }},
		{"too-many-events", func(s *State) { s.Events = make([]Event, eventLimit+1) }},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			s := New(testBoard())
			issue(t, s, 0, 2)
			advance(t, s, 3)
			tc.alter(s)
			if err := ValidateState(s); err == nil {
				t.Fatal("Corrupted save accepted")
			}
		})
	}
}
