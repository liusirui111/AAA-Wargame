package engine

import (
	"encoding/json"
	"reflect"
	"slices"
	"strings"
	"testing"
)

// 两方各四分，另有两分中立据点。两支部队各距敌方三分据点一步。
func victoryField() Scenario {
	m := suppliedField()
	m.Theater, m.VictoryTarget = "east", 7
	m.Cells[27] = Cell{Terrain: "town", Objective: true, Owner: "blue", HQ: "blue"}
	m.Cells[28].HQ = "red"
	m.Cells[1] = Cell{Terrain: "plain", Objective: true, Owner: "red", VP: 3}
	m.Cells[46] = Cell{Terrain: "plain", Objective: true, Owner: "blue", VP: 3}
	m.Cells[2] = Cell{Terrain: "plain", Objective: true, VP: 2}
	m.Cells[7] = Cell{Terrain: "river", Sea: true}
	return m
}

func victoryStart(t *testing.T, m Scenario) *State {
	t.Helper()
	if err := Validate(m); err != nil {
		t.Fatal(err)
	}
	s := New(m)
	if err := ValidateState(s); err != nil {
		t.Fatal(err)
	}
	return s
}

func verifyVictory(t *testing.T, s *State, winner, reason string) {
	t.Helper()
	if s.Winner != winner || s.HoldMinutes != 0 || s.HoldSide != "" || s.Events[len(s.Events)-1].Audience != "" ||
		!strings.Contains(s.Events[len(s.Events)-1].Text, reason) {
		t.Fatalf("Unexpected result %q, clock %s/%d, report %+v", s.Winner, s.HoldSide, s.HoldMinutes, s.Events[len(s.Events)-1])
	}
	raw, err := json.Marshal(s)
	if err != nil {
		t.Fatal(err)
	}
	var saved State
	if err := json.Unmarshal(raw, &saved); err != nil {
		t.Fatal(err)
	}
	if err := ValidateState(&saved); err != nil {
		t.Fatal(err)
	}
	saved.Step("blue")
	if !reflect.DeepEqual(*s, saved) {
		t.Fatal("Terminal save changed after restore or step")
	}
	for _, side := range []string{"blue", "red", "viewer"} {
		view := s.ViewFor(side)
		if view.Winner != winner || view.Surrendered != s.Surrendered || view.Theater != s.Theater ||
			view.VictoryTarget != s.VictoryTarget || !reflect.DeepEqual(view.Cells, s.Cells) {
			t.Fatalf("Missing public result for %s", side)
		}
	}
	rejectArmyMutation(t, s, "Game over", func() error { return s.Surrender("blue") })
}

func TestVictoryPointsTransfer(t *testing.T) {
	for i, winner := range []string{"blue", "red"} {
		m := victoryField()
		s := victoryStart(t, m)
		if s.VictoryPoints("blue") != 4 || s.VictoryPoints("red") != 4 || s.VictoryPoints("guest") != 0 || s.passable(7) {
			t.Fatal("Invalid default weights, neutral score or sea")
		}
		issue(t, s, i, []int{1, 46}[i])
		advance(t, s, 23)
		if s.Winner != "" || s.VictoryPoints(winner) != 4 {
			t.Fatal("Objective scored before arrival")
		}
		advance(t, s, 1)
		verifyVictory(t, s, winner, "7分")
		if s.Surrendered != "" || s.VictoryPoints(winner) != 7 || s.VictoryPoints(opposingSide(winner)) != 1 || m.VictoryPoints(winner) != 4 {
			t.Fatal("Capture did not transfer points exclusively")
		}
	}
	m := victoryField()
	m.VictoryTarget = 10
	m.Cells[27].HQ, m.Cells[28].HQ = "", ""
	s := victoryStart(t, m)
	issue(t, s, 0, 1)
	advance(t, s, 160)
	if s.HoldMinutes != 0 || s.HoldSide != "" || s.Winner != "" || s.VictoryPoints("blue") != 7 {
		t.Fatal("Majority timer ended a points campaign")
	}
	s.Units[0].At = 0
	s.Units[1].At = 1
	advance(t, s, 1)
	if s.VictoryPoints("blue") != 4 || s.VictoryPoints("red") != 4 {
		t.Fatal("Recapture did not reverse ownership")
	}
}

func TestVictoryHeadquarters(t *testing.T) {
	m := victoryField()
	m.VictoryTarget = 10
	m.Cells[1].Terrain, m.Cells[1].HQ = "town", "red"
	s := victoryStart(t, m)
	issue(t, s, 0, 1)
	advance(t, s, 24)
	if s.Winner != "" || s.Cells[1].HQ != "red" || s.Cells[1].Owner != "blue" {
		t.Fatal("Partial capture ended the war or changed headquarters identity")
	}
	s.Units[0].At = 28
	advance(t, s, 1)
	verifyVictory(t, s, "blue", "被迫投降")
	if s.Surrendered != "" || s.VictoryPoints("blue") >= s.VictoryTarget {
		t.Fatal("Forced surrender was misclassified")
	}
	s.Surrendered = "red"
	if ValidateState(s) == nil {
		t.Fatal("Accepted voluntary surrender after a forced result")
	}
}

func TestVictorySimultaneous(t *testing.T) {
	// 先到的一方短暂达到七分，同一分钟内双方互换据点，结算时仍然各四分。
	exchange := victoryStart(t, victoryField())
	issue(t, exchange, 0, 1)
	issue(t, exchange, 1, 46)
	advance(t, exchange, 24)
	if exchange.Winner != "" || exchange.VictoryPoints("blue") != 4 || exchange.VictoryPoints("red") != 4 {
		t.Fatal("Transient score ended a simultaneous exchange")
	}
	for _, bothHQ := range []bool{true, false} {
		m := victoryField()
		m.Cells[27].HQ = ""
		m.Cells[46].Terrain, m.Cells[46].HQ, m.Cells[46].VP = "town", "blue", 1
		m.Cells[27].VP = 3
		if bothHQ {
			m.Cells[28].HQ = ""
			m.Cells[1].Terrain, m.Cells[1].HQ = "town", "red"
		} else {
			m.Cells[2].VP, m.Cells[1].VP = 1, 4
		}
		s := victoryStart(t, m)
		issue(t, s, 0, 1)
		issue(t, s, 1, 46)
		advance(t, s, 24)
		verifyVictory(t, s, "draw", "平局")
		if !bothHQ && !strings.Contains(s.Events[len(s.Events)-1].Text, "胜利点") {
			t.Fatal("Missing mixed draw explanation")
		}
	}
	s := victoryStart(t, victoryField())
	s.Units = s.Units[1:]
	s.Cells[1].Owner = "blue"
	advance(t, s, 1)
	verifyVictory(t, s, "red", "全歼")
	s = victoryStart(t, victoryField())
	s.Units = nil
	s.Cells[28].Owner = "blue"
	advance(t, s, 1)
	verifyVictory(t, s, "draw", "覆灭")
}

func TestVictorySurrenderClearsFocus(t *testing.T) {
	m := victoryField()
	m.Units[1].At = 8
	s := victoryStart(t, m)
	sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 1, Action: "form", UnitIDs: []string{"b"}})
	sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 1, Action: "focus-fire", Line: []int{8}})
	if err := s.Surrender("red"); err != nil {
		t.Fatal(err)
	}
	if s.Armies[0].FireAt != nil || slices.Contains(s.ViewFor("blue").Visible, false) {
		t.Fatal("Terminal focus or visibility remained stale")
	}
	verifyVictory(t, s, "blue", "德奥联军主动投降")
}

func TestVictorySurrender(t *testing.T) {
	for _, side := range []string{"blue", "red"} {
		s := victoryStart(t, victoryField())
		rejectArmyMutation(t, s, "Invalid side", func() error { return s.Surrender("guest") })
		if err := s.Surrender(side); err != nil {
			t.Fatal(err)
		}
		if s.Surrendered != side || s.Minute != 0 {
			t.Fatal("Lost voluntary surrender or advanced time")
		}
		verifyVictory(t, s, opposingSide(side), "主动投降")
	}
	s := victoryStart(t, victoryField())
	s.Cells[28].Owner = "blue"
	rejectArmyMutation(t, s, "Game over", func() error { return s.Surrender("blue") })
	legacy := victoryStart(t, suppliedField())
	finished := victoryStart(t, suppliedField())
	if err := finished.Surrender("blue"); err != nil {
		t.Fatal(err)
	}
	if finished.Winner != "red" || finished.Surrendered != "blue" {
		t.Fatal("Wrong surrender outcome")
	}
	if err := ValidateState(finished); err != nil {
		t.Fatal(err)
	}
	raw, err := json.Marshal(legacy)
	if err != nil {
		t.Fatal(err)
	}
	for _, key := range []string{"victoryTarget", "theater", "vp", "hq", "sea", "surrendered"} {
		if strings.Contains(string(raw), "\""+key+"\"") {
			t.Fatalf("New key in legacy save: %s", key)
		}
	}
}

func TestVictorySectors(t *testing.T) {
	m := victoryField()
	for _, at := range []int{16, 32} {
		u := m.Units[0]
		u.ID, u.At = map[int]string{16: "center", 32: "south"}[at], at
		m.Units = append(m.Units, u)
	}
	s := victoryStart(t, m)
	sendArmyOrder(t, s, "blue", ArmyOrder{Action: "organize"})
	for i, id := range []string{"b", "center", "south"} {
		if a := s.armySlot("blue", i+1); a == nil || !slices.Equal(a.Members, []string{id}) {
			t.Fatalf("Incorrect north-south grouping: %+v", s.Armies)
		}
	}
	m.Theater = ""
	s = victoryStart(t, m)
	sendArmyOrder(t, s, "blue", ArmyOrder{Action: "organize"})
	if len(s.Armies) != 1 || len(s.Armies[0].Members) != 3 {
		t.Fatal("Non-eastern campaign stopped grouping by column")
	}
}
