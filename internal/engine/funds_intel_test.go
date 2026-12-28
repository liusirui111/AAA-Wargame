package engine

import (
	"encoding/json"
	"maps"
	"strings"
	"testing"
)

func TestFundsPrivateSnapshots(t *testing.T) {
	m := fundsField()
	m.Units[1].At = 2
	s := New(m)
	s.Units[0].HP = 60
	s.Funds["blue"], s.Funds["red"] = 5, 63
	redBefore := intelJSON(t, s.ViewFor("red"))
	if err := s.Tactic("blue", "b", "reinforce", 5); err != nil {
		t.Fatal(err)
	}
	// 守军在敌方视野内，补员前后仍处于同一兵力档位。
	if v := s.ViewFor("red"); !v.Visible[0] || intelJSON(t, v) != redBefore {
		t.Fatal("Private spending or event changed an opponent snapshot")
	}
	if len(s.ViewFor("observer").Funds) != 0 {
		t.Fatal("Invalid side received funds")
	}
	for _, winner := range []string{"", "blue"} {
		s.Winner = winner
		blue, red := s.ViewFor("blue"), s.ViewFor("red")
		if !maps.Equal(blue.Funds, map[string]int{"blue": 0}) || !maps.Equal(red.Funds, map[string]int{"red": 63}) {
			t.Fatalf("Invalid side balances: %v, %v", blue.Funds, red.Funds)
		}
		if len(blue.Events) != len(red.Events)+1 || !strings.Contains(blue.Events[len(blue.Events)-1].Text, "军费") ||
			strings.Contains(intelJSON(t, red), "军费") {
			t.Fatal("Reinforcement event was not restricted to the correct side")
		}
		blue.Funds["blue"] = 999
		red.Funds["blue"] = 999
		checkBalances(t, s, 0, 63)
		if other := s.ViewFor("blue"); !maps.Equal(other.Funds, map[string]int{"blue": 0}) || other.Units[0].HP != 65 {
			t.Fatal("Teammate received a modified balance or stale strength")
		}
	}
}

func checkEnemyRoutHidden(t *testing.T, s *State) {
	t.Helper()
	v := s.ViewFor("red")
	if len(v.Units) != 2 {
		t.Fatal("Expected one visible opponent")
	}
	for _, u := range v.Units {
		if u.Side == "blue" && (u.Routed || u.RoutTo != nil || u.RegroupUntil != 0 || u.Disruption != 0 ||
			len(u.Path) > 0 || len(u.Waypoints) > 0 || u.Progress != 0) {
			t.Fatalf("Opponent received private retreat data: %+v", u)
		}
	}
	for _, event := range v.Events {
		if strings.Contains(event.Text, "重整") || strings.Contains(event.Text, "组织崩溃") || strings.Contains(event.Text, "军费") {
			t.Fatalf("Opponent received a private event: %s", event.Text)
		}
	}
}

func TestFundsLegacyWithdrawal(t *testing.T) {
	s := New(fundsField())
	s.Funds = nil
	u := &s.Units[0]
	u.Stance, u.Aim, u.Path, u.Until = "withdraw", 1, []int{1}, 24
	u.Disruption, u.RegroupUntil = 100, 34
	if err := ValidateState(s); err != nil {
		t.Fatalf("Legacy regrouping save rejected: %v", err)
	}
	s.InitFunds()
	s.Winner = "red"
	checkEnemyRoutHidden(t, s)
	for _, enemy := range s.ViewFor("red").Units {
		if enemy.Side == "blue" && (enemy.Aim == 1 || enemy.Stance != "" || enemy.Until != 0) {
			t.Fatal("Legacy withdrawal target leaked in final view")
		}
	}
	if own := s.ViewFor("blue").Units[0]; own.Aim != 1 || own.Until != 24 || own.RegroupUntil != 34 {
		t.Fatal("Legacy withdrawal changed in own view")
	}
}

func TestFundsRoutToZeroAndRegroup(t *testing.T) {
	m := fundsField()
	m.Units[0].At, m.Units[1].At = 1, 2
	s := New(m)
	s.Units[0].Disruption = 99
	advance(t, s, 6)
	v := s.ViewFor("blue")
	u := &v.Units[0]
	if !u.Routed || u.RoutTo == nil || *u.RoutTo != 0 || len(u.Path) != 1 || u.Path[0] != 0 || u.Progress <= 0 {
		t.Fatalf("Missing route to town zero: %+v", u)
	}
	before := intelJSON(t, s)
	*u.RoutTo, u.Path[0] = 12, 13
	if intelJSON(t, s) != before {
		t.Fatal("Projected retreat target or path aliases the saved state")
	}
	checkEnemyRoutHidden(t, s)
	s.Winner = "red"
	checkEnemyRoutHidden(t, s)
	s.Winner = ""
	checkReinforcementDenied(t, s, "blue", "b", 1, "Reinforcement unavailable")
	var saved State
	if err := json.Unmarshal([]byte(before), &saved); err != nil {
		t.Fatal(err)
	}
	s = &saved
	advance(t, s, 23)
	arrived := s.Units[0]
	if arrived.At != 0 || arrived.Routed || arrived.RoutTo != nil || arrived.RegroupUntil <= s.Minute || arrived.HP >= 100 {
		t.Fatalf("Expected a wounded unit regrouping at town zero: %+v", arrived)
	}
	checkEnemyRoutHidden(t, s)
	s.Winner = "red"
	checkEnemyRoutHidden(t, s)
	s.Winner = ""
	advance(t, s, arrived.RegroupUntil-s.Minute-1)
	checkReinforcementDenied(t, s, "blue", "b", 1, "Reinforcement unavailable")
	advance(t, s, 1)
	if s.Units[0].HP != arrived.HP || s.Units[0].RegroupUntil != 0 {
		t.Fatal("Regrouping changed HP or did not finish on time")
	}
	missing := 100 - arrived.HP
	if err := s.Tactic("blue", "b", "reinforce", missing); err != nil {
		t.Fatal(err)
	}
	if s.Units[0].HP != 100 {
		t.Fatal("Paid reinforcement failed after regrouping")
	}
	checkBalances(t, s, 100-missing, 100)
	checkEnemyRoutHidden(t, s)
}
