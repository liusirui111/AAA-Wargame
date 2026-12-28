package engine

import (
	"encoding/json"
	"reflect"
	"testing"
)

func commandField() Scenario {
	m := suppliedField()
	reserve := m.Units[0]
	reserve.ID, reserve.Name, reserve.At = "reserve", "后备团", 16
	m.Units = append(m.Units, reserve)
	return m
}

func TestGeneralTransferAndAuthority(t *testing.T) {
	s := New(commandField())
	if err := s.Tactic("blue", "b", "appoint", 1); err != nil {
		t.Fatal(err)
	}
	if err := s.Appoint("red", "r", 1); err != nil {
		t.Fatal(err)
	}
	if err := s.Appoint("blue", "reserve", 1); err != nil {
		t.Fatal(err)
	}
	if s.Units[0].General != 0 || s.Units[1].General != 1 || s.Units[2].General != 1 {
		t.Fatal("Assignment crossed faction boundaries or left a duplicate")
	}
	if err := ValidateState(s); err != nil {
		t.Fatal(err)
	}
	before, _ := json.Marshal(s)
	for _, err := range []error{
		s.Appoint("red", "reserve", 2),
		s.Appoint("red", "missing", 2),
		s.Appoint("blue", "reserve", -1),
		s.Appoint("blue", "reserve", 4),
	} {
		if err == nil {
			t.Fatal("Accepted unauthorized appointment")
		}
	}
	after, _ := json.Marshal(s)
	if string(before) != string(after) {
		t.Fatal("Rejected order affected state")
	}
	if err := s.Appoint("blue", "reserve", 0); err != nil || s.Units[2].General != 0 {
		t.Fatal("General was not dismissed")
	}
}

func TestGeneralCombatLockAndRelease(t *testing.T) {
	s := New(commandField())
	if err := s.Appoint("blue", "b", 1); err != nil {
		t.Fatal(err)
	}
	if err := s.Appoint("blue", "reserve", 3); err != nil {
		t.Fatal(err)
	}
	s.Units[0].HP = 1
	s.Units[1].At = 1
	s.refreshObservation()
	for _, err := range []error{
		s.Appoint("blue", "b", 0),
		s.Appoint("blue", "b", 3),
		s.Appoint("blue", "reserve", 1),
	} {
		if err == nil || err.Error() != "Unit in combat" {
			t.Fatalf("Missing combat restriction: %v", err)
		}
	}
	if s.Units[0].General != 1 || s.Units[2].General != 3 {
		t.Fatal("Rejected assignment partially applied")
	}
	advance(t, s, 5)
	if len(s.Units) != 2 {
		t.Fatal("Expected destruction of the lead unit")
	}
	if err := s.Appoint("blue", "reserve", 1); err != nil || s.Units[1].General != 1 {
		t.Fatal("General not available after unit destruction")
	}
}

func TestVeteranModifiers(t *testing.T) {
	s := New(suppliedField())
	u, v := &s.Units[0], &s.Units[1]
	for xp, want := range map[int]int{0: 100, 24: 100, 25: 105, 49: 105, 50: 110, 74: 110, 75: 115, 99: 115, 100: 120} {
		u.XP = xp
		if got := s.strike(100, u, v); got != want {
			t.Fatalf("XP %d yielded %d, expected %d", xp, got, want)
		}
	}
	u.XP, u.General = 0, 1
	if s.strike(100, u, v) != 115 {
		t.Fatal("Missing attack bonus")
	}
	u.General, v.General = 0, 2
	if s.strike(100, u, v) != 85 {
		t.Fatal("Missing defense bonus")
	}
	u.General, u.XP = 1, 100
	if s.strike(100, u, v) != 117 {
		t.Fatal("Unexpected combined bonus")
	}
}

func TestExperienceOncePerVolley(t *testing.T) {
	m := suppliedField()
	m.Cells[0].Objective, m.Cells[0].Owner = true, "blue"
	m.Units[1].At = 1
	second := m.Units[1]
	second.ID, second.At = "red2", 8
	m.Units = append(m.Units, second)
	s := New(m)
	s.Units[0].General = 3
	advance(t, s, 4)
	if s.Units[0].XP != 0 {
		t.Fatal("XP awarded before first shot")
	}
	advance(t, s, 1)
	if s.Units[0].XP != 8 || s.Units[0].Supply != 99 || s.Units[1].XP != 8 || s.Units[1].Supply != 97 || s.Units[2].XP != 5 {
		t.Fatalf("Incorrect simultaneous experience or logistics: %+v", s.Units)
	}
	for _, u := range s.ViewFor("red").Units {
		if u.Side == "blue" && (u.XP != 0 || u.General != 0) {
			t.Fatal("Enemy veteran data disclosed")
		}
	}
	s.Units[0].XP = 98
	advance(t, s, 5)
	if s.Units[0].XP != 100 {
		t.Fatal("XP exceeded cap")
	}
}

func TestVeteranMusterPersistence(t *testing.T) {
	m := suppliedField()
	m.Cells[27].Terrain = "town"
	s := New(m)
	if err := s.Appoint("blue", "b", 1); err != nil {
		t.Fatal(err)
	}
	if err := s.Recruit("blue", 27); err != nil {
		t.Fatal(err)
	}
	advance(t, s, 37)
	raw, err := json.Marshal(s)
	if err != nil {
		t.Fatal(err)
	}
	var restored State
	if err = json.Unmarshal(raw, &restored); err != nil {
		t.Fatal(err)
	}
	if err = ValidateState(&restored); err != nil {
		t.Fatal(err)
	}
	restored.Musters[0].Side = "red"
	if ValidateState(&restored) == nil {
		t.Fatal("Wrong-side muster accepted")
	}
	restored.Musters[0].Side = "blue"
	advance(t, &restored, 8)
	if len(restored.Units) != 3 || restored.Units[0].General != 1 {
		t.Fatal("Lost assignment or recruitment across save")
	}
	if recruit := restored.Units[2]; recruit.General != 0 || recruit.XP != 0 || recruit.Side != "blue" || recruit.At != 27 {
		t.Fatalf("Unexpected recruit: %+v", recruit)
	}
}

func TestVeteranSaveAndScenario(t *testing.T) {
	m := commandField()
	m.Units[0].XP = 1
	if Validate(m) == nil {
		t.Fatal("Scenario injected experience")
	}
	m.Units[0].XP, m.Units[0].General = 0, 1
	if Validate(m) == nil {
		t.Fatal("Scenario injected a commander")
	}
	s := New(commandField())
	s.Units[0].XP, s.Units[0].General = 100, 2
	data, err := json.Marshal(s)
	if err != nil {
		t.Fatal(err)
	}
	var saved State
	if err := json.Unmarshal(data, &saved); err != nil {
		t.Fatal(err)
	}
	if err := ValidateState(&saved); err != nil || !reflect.DeepEqual(saved, *s) {
		t.Fatal("Veteran save round trip failed")
	}
	for _, stats := range [][2]int{{-1, 0}, {101, 0}, {0, -1}, {0, 4}, {0, 2}} {
		s.Units[2].XP, s.Units[2].General = stats[0], stats[1]
		if ValidateState(s) == nil {
			t.Fatalf("Accepted invalid XP or commander pair: %v", stats)
		}
	}
}
