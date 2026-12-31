package engine

import (
	"bytes"
	"encoding/json"
	"testing"
)

func nationalBoard13() Scenario {
	m := testBoard()
	m.Theater, m.VictoryTarget = "east", 4
	m.Units[0].Nation, m.Units[1].Nation = "russia", "germany"
	a := m.Units[1]
	a.ID, a.Nation, a.At = "a13", "austria", 40
	m.Units = append(m.Units, a)
	for _, u := range m.Units {
		m.Cells[u.At] = Cell{Terrain: "town", Objective: true, Owner: u.Side, Nation: u.Nation, VP: 1}
	}
	return m
}

func reloadNation13(t *testing.T, s *State) *State {
	t.Helper()
	data, err := json.Marshal(s)
	if err != nil {
		t.Fatal(err)
	}
	var restored State
	if err := json.Unmarshal(data, &restored); err != nil {
		t.Fatal(err)
	}
	if err := ValidateState(&restored); err != nil {
		t.Fatal(err)
	}
	return &restored
}

func TestNationsRecruitAndCapture(t *testing.T) {
	m := nationalBoard13()
	if err := Validate(m); err != nil {
		t.Fatal(err)
	}
	s := New(m)
	if !s.NationsEnabled() {
		t.Fatal("Missing nation mode")
	}
	for _, u := range s.Units {
		if err := s.Recruit(u.Side, u.At); err != nil {
			t.Fatal(err)
		}
	}
	s = reloadNation13(t, s)
	advance(t, s, 45)
	if len(s.Units) != 6 {
		t.Fatal("Missing reinforcements")
	}
	for i, u := range s.Units[3:] {
		if u.Nation != m.Units[i].Nation || s.Musters[i].Nation != u.Nation {
			t.Fatal("Reinforcement assigned to wrong country")
		}
	}
	s = New(m)
	if err := s.Recruit("red", 40); err != nil {
		t.Fatal(err)
	}
	s.Units[2].At, s.Units[1].At = 41, 40
	s.capture()
	s.resolveMusters()
	if s.Cells[40].Nation != "austria" || len(s.Musters) != 1 {
		t.Fatal("Ally took control")
	}
	s.Units[1].At, s.Units[0].At = 47, 40
	s.capture()
	s.resolveMusters()
	if s.Cells[40].Nation != "russia" || len(s.Musters) != 0 {
		t.Fatal("Capture failed to replace ownership or cancel training")
	}
	s.Units[0].At, s.Units[1].At = 0, 40
	s.capture()
	if s.Cells[40].Nation != "germany" || m.Cells[40].Nation != "austria" {
		t.Fatal("Recapture corrupted ownership")
	}
	reloadNation13(t, s)
}

func TestNationsBattleAndPrivacy(t *testing.T) {
	s := New(nationalBoard13())
	s.Units[2].At, s.Units[2].HP = 1, 1
	advance(t, s, 5)
	s = reloadNation13(t, s)
	if a := s.NationLosses["austria"]; a.HP != 1 || a.Units != 1 || s.NationLosses["germany"].HP != 0 ||
		s.NationLosses["russia"].HP == 0 || s.NationLosses["russia"].HP != s.Casualties.Blue.HP {
		t.Fatal("Wrong national damage totals")
	}
	red, blue := s.ViewFor("red"), s.ViewFor("blue")
	if len(red.NationLosses) != 2 || len(blue.NationLosses) != 1 || blue.NationLosses["russia"].HP == 0 || red.NationLosses["austria"].Units != 1 {
		t.Fatal("Incorrect loss projection")
	}
	delete(red.NationLosses, "austria")
	s.Winner = "blue"
	if len(s.ViewFor("blue").NationLosses) != 3 {
		t.Fatal("Missing final totals")
	}
	s.Winner = ""
	delete(s.NationLosses, "austria")
	if ValidateState(s) == nil {
		t.Fatal("Missing national total accepted")
	}
}

func TestNationsLegacyAndInvalid(t *testing.T) {
	m := nationalBoard13()
	m.Units[0].Nation = "germany"
	if Validate(m) == nil {
		t.Fatal("Wrong unit side accepted")
	}
	m.Units[0].Nation = "russia"
	m.Cells[0].Nation = ""
	if Validate(m) == nil {
		t.Fatal("Unmarked controlled town accepted")
	}
	for i := range m.Units {
		m.Units[i].Nation = ""
	}
	for i := range m.Cells {
		m.Cells[i].Nation = ""
	}
	s := New(m)
	if err := s.Recruit("red", 40); err != nil {
		t.Fatal(err)
	}
	s = reloadNation13(t, s)
	advance(t, s, 45)
	raw, err := json.Marshal(s)
	if err != nil || s.NationsEnabled() || bytes.Contains(raw, []byte(`"nation`)) {
		t.Fatal("Legacy scenario gained national fields")
	}
}
