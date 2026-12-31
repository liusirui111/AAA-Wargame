package engine

import (
	"encoding/json"
	"slices"
	"testing"
)

func TestVictoryBoardValidation(t *testing.T) {
	for _, tc := range []struct {
		name string
		edit func(*Scenario)
	}{
		{"negative-target", func(m *Scenario) { m.Theater = ""; m.VictoryTarget = -1 }},
		{"half", func(m *Scenario) { m.VictoryTarget = 5 }},
		{"above-total", func(m *Scenario) { m.VictoryTarget = 11 }},
		{"unknown-theater", func(m *Scenario) { m.Theater = "west" }},
		{"east-without-target", func(m *Scenario) { *m = suppliedField(); m.Theater = "east" }},
		{"legacy-weight", func(m *Scenario) { *m = suppliedField(); m.Cells[27].VP = 1 }},
		{"legacy-hq", func(m *Scenario) { *m = suppliedField(); m.Cells[28].HQ = "red" }},
		{"negative-weight", func(m *Scenario) { m.Cells[27].VP = -1 }},
		{"too-heavy", func(m *Scenario) { m.Cells[27].VP = 21; m.VictoryTarget = 25 }},
		{"non-objective", func(m *Scenario) { m.Cells[4].VP = 1 }},
		{"unknown-hq", func(m *Scenario) { m.Cells[4] = Cell{Terrain: "town", Objective: true, Owner: "blue", HQ: "green"} }},
		{"neutral-hq", func(m *Scenario) { m.Cells[27].Owner = "" }},
		{"one-sided-hq", func(m *Scenario) { m.Cells[28].HQ = "" }},
		{"rural-hq", func(m *Scenario) { m.Cells[27].Terrain = "plain" }},
		{"land-sea", func(m *Scenario) { m.Cells[4].Sea = true }},
		{"sea-road", func(m *Scenario) { m.Cells[7].Road = true }},
		{"sea-objective", func(m *Scenario) { m.Cells[7].Objective = true }},
		{"sea-deployment", func(m *Scenario) { m.Units[0].At = 7 }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			m := victoryField()
			tc.edit(&m)
			if Validate(m) == nil || ValidateState(&State{Scenario: m}) == nil {
				t.Fatal("Invalid map accepted in scenario or save")
			}
		})
	}
	m := victoryField()
	m.Cells[1].VP = 20
	m.VictoryTarget = 27
	victoryStart(t, m)
}

func TestVictoryOpeningValidation(t *testing.T) {
	for _, tc := range []struct {
		name string
		edit func(*Scenario)
	}{
		{"one-side-already-won", func(m *Scenario) { m.Cells[1].Owner = "blue" }},
		{"wrong-original-owner", func(m *Scenario) { m.Cells[27].Owner = "red"; m.Cells[46].HQ = "blue"; m.Cells[46].Terrain = "town" }},
		{"opening-points", func(m *Scenario) { m.Units[1].At = 46 }},
		{"opening-headquarters", func(m *Scenario) { m.Units[1].At = 27 }},
		{"opening-draw", func(m *Scenario) { m.Units[0].At = 28; m.Units[1].At = 27 }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			m := victoryField()
			tc.edit(&m)
			cells := slices.Clone(m.Cells)
			if Validate(m) == nil || !slices.Equal(cells, m.Cells) {
				t.Fatal("Invalid opening accepted or input mutated")
			}
		})
	}
	m := victoryField()
	m.Units[0].At = 2
	s := victoryStart(t, m)
	if s.VictoryPoints("blue") != 6 || m.Cells[2].Owner != "" {
		t.Fatal("Legal opening capture did not transfer points independently")
	}
}

func TestVictoryStoredResults(t *testing.T) {
	for _, tc := range []struct {
		name string
		edit func(*State)
	}{
		{"fabricated-winner", func(s *State) { s.Winner = "red" }},
		{"fabricated-draw", func(s *State) { s.Winner = "draw" }},
		{"points-without-result", func(s *State) { s.Cells[1].Owner = "blue" }},
		{"wrong-hq-winner", func(s *State) { s.Cells[27].Owner = "red"; s.Winner = "blue" }},
		{"clock", func(s *State) { s.HoldSide = "red"; s.HoldMinutes = 1 }},
		{"clock-without-side", func(s *State) { s.HoldMinutes = 1 }},
		{"unknown-side", func(s *State) { s.Surrendered = "guest"; s.Winner = "blue" }},
		{"surrender-without-winner", func(s *State) { s.Surrendered = "red" }},
		{"self-win", func(s *State) { s.Surrendered = "red"; s.Winner = "red" }},
		{"already-eliminated", func(s *State) { s.Units = s.Units[1:]; s.Surrendered = "blue"; s.Winner = "red" }},
		{"already-scored", func(s *State) { s.Cells[1].Owner = "blue"; s.Winner = "blue"; s.Surrendered = "red" }},
		{"legacy-surrender-self-win", func(s *State) { *s = *New(suppliedField()); s.Surrendered = "blue"; s.Winner = "blue" }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s := New(victoryField())
			s.Minute = 20
			tc.edit(s)
			if ValidateState(s) == nil {
				t.Fatal("Accepted inconsistent victory state")
			}
		})
	}
	// 地图载入只接收剧本字段，伪造的终局字段不参与开局。
	raw, err := json.Marshal(State{Scenario: victoryField(), Winner: "blue", Surrendered: "red"})
	if err != nil {
		t.Fatal(err)
	}
	var m Scenario
	if err := json.Unmarshal(raw, &m); err != nil {
		t.Fatal(err)
	}
	s := victoryStart(t, m)
	if s.Winner != "" || s.Surrendered != "" {
		t.Fatal("Untrusted map provided terminal state")
	}
}
