package engine

import (
	"encoding/json"
	"maps"
	"math"
	"reflect"
	"testing"
)

func fundsField() Scenario {
	m := testBoard()
	m.Cells[0] = Cell{Terrain: "town", Objective: true, Owner: "blue"}
	m.Cells[47] = Cell{Terrain: "town", Objective: true, Owner: "red"}
	return m
}

func checkBalances(t *testing.T, s *State, blue, red int) {
	t.Helper()
	if !maps.Equal(s.Funds, map[string]int{"blue": blue, "red": red}) {
		t.Fatalf("Minute %d: got %v, expected blue %d red %d", s.Minute, s.Funds, blue, red)
	}
}

func TestFundsHourlyIncome(t *testing.T) {
	m := fundsField()
	m.Cells[8] = Cell{Terrain: "town", Objective: true}
	m.Cells[9] = Cell{Terrain: "town"}
	m.Cells[10] = Cell{Terrain: "bridge", Owner: "red", Objective: true}
	m.Cells[11] = Cell{Terrain: "plain", Owner: "blue", Objective: true}
	m.Cells[12] = Cell{Terrain: "town", Owner: "blue", Objective: true}
	if err := Validate(m); err != nil {
		t.Fatal(err)
	}
	s := New(m)
	s.Units[0].HP = 45
	checkBalances(t, s, 100, 100)
	advance(t, s, 59)
	checkBalances(t, s, 100, 100)
	advance(t, s, 1)
	checkBalances(t, s, 110, 105)
	advance(t, s, 60)
	checkBalances(t, s, 120, 110)
	if s.Units[0].HP != 45 {
		t.Fatal("Town granted free HP")
	}
	s = New(testBoard())
	advance(t, s, 60)
	checkBalances(t, s, 100, 100)
}

func TestFundsCaptureOnHour(t *testing.T) {
	m := fundsField()
	m.Cells[1] = Cell{Terrain: "town", Owner: "red", Objective: true}
	s := New(m)
	advance(t, s, 36)
	issue(t, s, 0, 1)
	advance(t, s, 23)
	if s.Cells[1].Owner != "red" {
		t.Fatal("Town fell before the hour")
	}
	advance(t, s, 1)
	if s.Cells[1].Owner != "blue" || s.Units[0].At != 1 {
		t.Fatal("Expected a capture at minute 60")
	}
	checkBalances(t, s, 110, 105)
}

func TestFundsWeightedTheater(t *testing.T) {
	m := victoryField()
	m.Cells[27].VP, m.Cells[1].VP = 3, 1
	m.Units[0].At = 27
	s := victoryStart(t, m)
	s.Units[0].HP = 89
	advance(t, s, 60)
	checkBalances(t, s, 105, 105)
	if err := s.Reinforce("blue", "b", 11); err != nil {
		t.Fatal(err)
	}
	checkBalances(t, s, 94, 105)
	if s.HoldSide != "" || s.HoldMinutes != 0 || s.Winner != "" || s.Units[0].HP != 100 {
		t.Fatal("Reinforcement changed weighted victory state or failed to restore HP")
	}
}

func TestFundsReinforceAndRepeat(t *testing.T) {
	s := New(fundsField())
	u := &s.Units[0]
	u.HP, u.Morale, u.Disruption, u.Supply, u.XP = 41, 30, 40, 55, 8
	want := *u
	want.HP = 100
	if err := s.Reinforce("blue", "b", 59); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(*u, want) {
		t.Fatalf("Unexpected unit after reinforcement: %+v", u)
	}
	checkBalances(t, s, 41, 100)
	checkReinforcementDenied(t, s, "blue", "b", 59, "Invalid reinforcement")
	u.HP = 15
	if err := s.Reinforce("blue", "b", 41); err != nil {
		t.Fatal(err)
	}
	checkBalances(t, s, 0, 100)
	if u.HP != 56 {
		t.Fatal("Partial reinforcement changed HP incorrectly")
	}
	checkReinforcementDenied(t, s, "blue", "b", 41, "Insufficient funds")
	s.Units[1].HP = 80
	if err := s.Reinforce("red", "r", 5); err != nil {
		t.Fatal(err)
	}
	checkBalances(t, s, 0, 95)
	if err := ValidateState(s); err != nil {
		t.Fatal(err)
	}
}

func TestFundsSharedByArmy(t *testing.T) {
	m := fundsField()
	m.Cells[8] = Cell{Terrain: "town", Objective: true, Owner: "blue"}
	second := m.Units[0]
	second.At, second.ID = 8, "second"
	m.Units = append(m.Units, second)
	s := New(m)
	s.Units[0].HP, s.Units[2].HP = 30, 50
	if err := s.CommandArmy("blue", ArmyOrder{Action: "form", ArmyID: 1, UnitIDs: []string{"b", "second"}}); err != nil {
		t.Fatal(err)
	}
	if err := s.Tactic("blue", "b", "reinforce", 70); err != nil {
		t.Fatal(err)
	}
	checkReinforcementDenied(t, s, "blue", "second", 31, "Insufficient funds")
	if err := s.Tactic("blue", "second", "reinforce", 30); err != nil {
		t.Fatal(err)
	}
	checkBalances(t, s, 0, 100)
	if len(s.Armies) != 1 || len(s.Armies[0].Members) != 2 || len(s.Armies[0].Manual) != 0 || s.Units[2].HP != 80 {
		t.Fatal("Reinforcing a second unit affected the army or spent the wrong amount")
	}
}

func checkReinforcementDenied(t *testing.T, s *State, side, id string, amount int, reason string) {
	t.Helper()
	before := intelJSON(t, s)
	err := s.Reinforce(side, id, amount)
	if err == nil || err.Error() != reason || before != intelJSON(t, s) {
		t.Fatalf("Expected unchanged state and %q, got %v", reason, err)
	}
}

func TestFundsRejectWithoutMutation(t *testing.T) {
	s := New(fundsField())
	s.Units[0].HP = 70
	for _, amount := range []int{math.MinInt, -1, 0, 31, math.MaxInt} {
		checkReinforcementDenied(t, s, "blue", "b", amount, "Invalid reinforcement")
	}
	checkReinforcementDenied(t, s, "red", "b", 1, "Not your unit")
	checkReinforcementDenied(t, s, "red", "missing", 1, "Not your unit")
	checkReinforcementDenied(t, s, "other", "b", 1, "Not your unit")
	s.Funds["blue"] = 8
	checkReinforcementDenied(t, s, "blue", "b", 9, "Insufficient funds")
	s.Winner = "draw"
	checkReinforcementDenied(t, s, "blue", "b", 1, "Game over")
	for _, tc := range []struct {
		name string
		edit func(*State, *Unit)
	}{
		{"outside", func(s *State, u *Unit) { u.At = 1 }},
		{"invalid-index", func(s *State, u *Unit) { u.At = -1 }},
		{"not-town", func(s *State, u *Unit) { s.Cells[0].Terrain = "bridge" }},
		{"not-objective", func(s *State, u *Unit) { s.Cells[0].Objective = false }},
		{"neutral", func(s *State, u *Unit) { s.Cells[0].Owner = "" }},
		{"enemy", func(s *State, u *Unit) { s.Cells[0].Owner = "red" }},
		{"march", func(s *State, u *Unit) { u.Path = []int{1} }},
		{"progress", func(s *State, u *Unit) { u.Progress = 0.1 }},
		{"fighting", func(s *State, u *Unit) { u.Fighting = true }},
		{"withdraw", func(s *State, u *Unit) { u.Stance = "withdraw" }},
		{"barrage", func(s *State, u *Unit) { u.Kind, u.Stance = "artillery", "barrage" }},
		{"routed", func(s *State, u *Unit) { u.Routed = true }},
		{"regroup", func(s *State, u *Unit) { u.RegroupUntil = 1 }},
		{"dead", func(s *State, u *Unit) { u.HP = 0 }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s := New(fundsField())
			s.Units[0].HP = 70
			tc.edit(s, &s.Units[0])
			checkReinforcementDenied(t, s, "blue", "b", 1, "Reinforcement unavailable")
		})
	}
}

func TestFundsSaveCompatibility(t *testing.T) {
	s := New(fundsField())
	s.Minute = 120
	s.Funds = nil
	var old State
	if err := json.Unmarshal([]byte(intelJSON(t, s)), &old); err != nil {
		t.Fatal(err)
	}
	if err := ValidateState(&old); err != nil || old.Funds != nil {
		t.Fatalf("Legacy save changed or rejected: %v", err)
	}
	old.InitFunds()
	checkBalances(t, &old, 100, 100)
	old.Funds["blue"], old.Funds["red"] = 0, 120
	var restored State
	if err := json.Unmarshal([]byte(intelJSON(t, &old)), &restored); err != nil {
		t.Fatal(err)
	}
	restored.InitFunds()
	checkBalances(t, &restored, 0, 120)
	if err := ValidateState(&restored); err != nil {
		t.Fatalf("Legal historical income rejected: %v", err)
	}
	for _, balances := range []map[string]int{
		{}, {"blue": 100}, {"red": 100}, {"blue": 100, "other": 100},
		{"blue": 0, "red": 0, "other": 1}, {"blue": -1, "red": 100}, {"blue": 100, "red": -1},
		{"blue": 121, "red": 0}, {"blue": 111, "red": 110}, {"blue": math.MaxInt, "red": math.MaxInt},
	} {
		s.Funds = balances
		s.InitFunds()
		if ValidateState(s) == nil {
			t.Fatalf("Invalid balances accepted: %v", balances)
		}
	}
	s.Funds = map[string]int{"blue": 101, "red": 0}
	s.Minute = 59
	if ValidateState(s) == nil {
		t.Fatal("Accepted income before first settlement")
	}
	s.Minute = 60
	s.Cells[47].Terrain = "plain"
	s.Funds["red"] = 101
	if ValidateState(s) == nil {
		t.Fatal("One town paid both sides at the same hour")
	}
	s.Funds["red"] = 100
	s.Cells[0].Terrain = "plain"
	if ValidateState(s) == nil {
		t.Fatal("Accepted income on a map without towns")
	}
}
