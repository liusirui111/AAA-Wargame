package engine

import (
	"encoding/json"
	"reflect"
	"slices"
	"testing"
)

func TestLandRegroupAfterCollapse(t *testing.T) {
	m := landField("plain", 18)
	m.Cells[17] = Cell{Terrain: "town", Objective: true, Owner: "blue"}
	s := New(m)
	u := &s.Units[1]
	u.Disruption = 98
	sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 1, Action: "attack", UnitIDs: []string{"a"}, Line: []int{19}})
	advance(t, s, 5)
	if u.Disruption != 100 || u.RegroupUntil != 0 || !u.Routed || u.RoutTo == nil ||
		len(u.Path) != 1 || s.distance(*u.RoutTo, 19) != 2 || s.distance(*u.RoutTo, 18) != 1 || len(s.BattleReadout("blue")) != 0 {
		t.Fatalf("Expected one-hex retreat without outgoing fire: %+v", u)
	}
	if len(s.Armies[0].Manual) != 0 || len(s.Armies[0].Targets) != 0 {
		t.Fatal("Retreat took manual control or retained a stale assignment")
	}
	aim := *u.RoutTo
	if err := s.Order("blue", "a", aim); err == nil || err.Error() != "Unit routed" {
		t.Fatalf("Ordinary order replaced regrouping: %v", err)
	}
	if err := s.Tactic("blue", "a", "dig", -1); err == nil || err.Error() != "Unit routed" {
		t.Fatalf("Tactic replaced regrouping: %v", err)
	}
	raw, err := json.Marshal(s)
	if err != nil {
		t.Fatal(err)
	}
	var restored State
	if err = json.Unmarshal(raw, &restored); err != nil {
		t.Fatal(err)
	}
	hp := s.Units[0].HP
	advance(t, s, 53)
	advance(t, &restored, 53)
	if u.At != aim || u.Routed || u.RoutTo != nil || u.RegroupUntil != 59 || u.Disruption != 100 || u.Stance != "" || s.Units[0].HP != hp || !reflect.DeepEqual(*s, restored) {
		t.Fatalf("Regrouping movement or save continuity failed: %+v", u)
	}
	advance(t, s, 1)
	if u.RegroupUntil != 0 || u.Disruption != 40 {
		t.Fatalf("Unexpected strength after regrouping: %+v", u)
	}
	count := len(s.Events)
	s.finishRegroup()
	if count != len(s.Events) {
		t.Fatal("Repeated completion report")
	}
	advance(t, s, 1)
	if len(u.Path) == 0 {
		t.Fatal("Army did not redeploy recovered unit")
	}
}

func TestLandRegroupPreservesRetreat(t *testing.T) {
	m := landField("plain", 18)
	m.Cells[17] = Cell{Terrain: "town", Objective: true, Owner: "blue"}
	s := New(m)
	s.Units[1].Disruption = 99
	if err := s.Tactic("blue", "a", "withdraw", 17); err != nil {
		t.Fatal(err)
	}
	advance(t, s, 5)
	if u := s.Units[1]; !u.Routed || u.RoutTo == nil || *u.RoutTo != 17 || u.Progress != 5.0/24 || !slices.Equal(u.Path, []int{17}) || u.RegroupUntil != 0 {
		t.Fatalf("Collapse reset an existing withdrawal: %+v", u)
	}
	advance(t, s, 19)
	if u := s.Units[1]; u.At != 17 || u.Stance != "" || u.RegroupUntil != 54 || u.Routed {
		t.Fatalf("Retreat did not complete: %+v", u)
	}
}

func TestLandRegroupNoExit(t *testing.T) {
	m := suppliedField()
	m.Units[1].At = 1
	m.Cells[8].Terrain = "river"
	s := New(m)
	s.Units[0].Disruption = 99
	advance(t, s, 5)
	if u := s.Units[0]; u.Stance != "" || len(u.Path) != 0 || u.RegroupUntil != 0 || !u.Routed || u.RoutTo != nil {
		t.Fatalf("Surrounded unit crossed river or failed to regroup: %+v", u)
	}
	advance(t, s, 10)
	if s.Units[0].RegroupUntil != 0 || !s.Units[0].Routed || len(s.BattleReadout("blue")) != 0 {
		t.Fatal("Incoming fire extended the timer or restored outgoing fire")
	}
}

func TestLandRegroupFogAndBarrage(t *testing.T) {
	m := suppliedField()
	m.Units[0].Kind, m.Units[1].At = "artillery", 4
	a := New(m)
	m.Units[1].At = 7
	b := New(m)
	for _, s := range []*State{a, b} {
		s.Units[1].Disruption = 99
		activate(t, s, "barrage", 4)
		advance(t, s, 8)
	}
	if !a.Units[1].Routed || a.Units[1].RegroupUntil != 0 || len(a.Units[1].Path) == 0 || *a.Units[1].RoutTo != 28 || b.Units[1].RegroupUntil != 0 || b.Units[1].Routed ||
		!reflect.DeepEqual(a.ViewFor("blue"), b.ViewFor("blue")) || a.Units[0].Disruption != 4 {
		t.Fatal("Blind bombardment revealed hidden hits or location of gun")
	}
}

func TestLandRegroupRecovery(t *testing.T) {
	s := New(suppliedField())
	s.Units[0].Disruption, s.Units[1].Disruption = 65, 65
	issue(t, s, 1, 46)
	advance(t, s, 5)
	if s.Units[0].Disruption != 59 || s.Units[1].Disruption != 65 {
		t.Fatal("Unexpected recovery while marching or resting")
	}
	s.Units[0].RegroupUntil, s.Units[0].Disruption = 6, 100
	if err := s.Tactic("blue", "b", "withdraw", 1); err != nil {
		t.Fatal(err)
	}
	advance(t, s, 1)
	if u := s.Units[0]; u.Disruption != 40 || u.RegroupUntil != 0 || u.Stance != "withdraw" || u.Progress == 0 {
		t.Fatalf("Regrouping overrode a manual withdrawal: %+v", u)
	}
}

func TestLandRegroupTimeLimit(t *testing.T) {
	m := landField("plain", 18)
	m.Units[1].Kind = "artillery"
	m.Cells[27].Owner = ""
	m.Cells[16] = Cell{Terrain: "town", Objective: true, Owner: "blue"}
	m.neighbors(18, func(at int) {
		if at != 19 {
			m.Cells[at].Terrain = "hill"
		}
	})
	s := New(m)
	s.Units[1].Disruption = 99
	advance(t, s, 5)
	u := &s.Units[1]
	if u.RegroupUntil != 0 || !u.Routed || !slices.Equal(u.Path, []int{17, 16}) {
		t.Fatalf("Slow retreat exceeded the time limit: %+v", u)
	}
	// 撤走敌军，单独检查重整和爬坡在同一分钟到期。
	// 新规则下爬坡与进城分开结算，走完整段路线后才开始计时。
	s.Units[0].At = 47
	// 野炮越丘耗时七十五分钟，抵达丘顶前不能开始重整。
	advance(t, s, 74)
	if u.At != 18 || u.Progress != 74.0/75 || u.RegroupUntil != 0 || !u.Routed {
		t.Fatalf("Artillery crossed the hill early: %+v", u)
	}
	advance(t, s, 1)
	if u.At != 17 || u.RegroupUntil != 0 || !u.Routed {
		t.Fatalf("Regrouped in the hills: %+v", u)
	}
	advance(t, s, 30)
	if u.At != 16 || u.RegroupUntil != 140 || u.Routed {
		t.Fatalf("Wrong arrival time: %+v", u)
	}
	advance(t, s, 29)
	if u.RegroupUntil != 140 || u.Disruption != 100 {
		t.Fatalf("Regrouping ended before minute 140: %+v", u)
	}
	advance(t, s, 1)
	if u.RegroupUntil != 0 || u.Disruption != 40 || u.Stance != "" || u.At == 18 {
		t.Fatalf("Regrouping did not finish with the retreat: %+v", u)
	}
}
