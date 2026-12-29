package engine

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"
)

// 同名部队同时向一格开火。受击编号不能取来火者，射手也不能指向目标编号。
func TestCombatUnitSameName(t *testing.T) {
	m := landField("plain", 18, 20)
	for i, id := range []string{"guard_red", "west_blue", "east_blue"} {
		m.Units[i].Name, m.Units[i].ID = "同名旅", id
	}
	s := New(m)
	advance(t, s, 5)
	own := map[int]string{18: "west_blue", 20: "east_blue"}
	shots, hits := 0, 0
	for _, e := range s.ViewFor("blue").Events {
		if e.Calc == "" {
			continue
		}
		if e.From != nil {
			if *e.At != 19 || e.UnitID != own[*e.From] {
				t.Fatal("Wrong shooter for shared target")
			}
			shots++
		} else {
			if e.UnitID != own[*e.At] {
				t.Fatal("Wrong defender for incoming fire")
			}
			hits++
		}
	}
	if shots != 2 || hits != 1 {
		t.Fatalf("Unexpected volley: shots=%d hits=%d", shots, hits)
	}
	if combatDetail(t, s, "red", 5, 19, false, "受击合计").UnitID != "guard_red" {
		t.Fatal("Wrong red defender")
	}
	for _, side := range []string{"blue", "red", "viewer"} {
		for _, e := range s.ViewFor(side).Events {
			if e.Audience != "" || e.UnitID != "" && (side == "viewer" || !strings.HasSuffix(e.UnitID, "_"+side) || e.Calc == "") {
				t.Fatalf("Leaked event for %s", side)
			}
		}
	}
	// 交换阵位并改名，原战报仍应指向交火时的单位。
	before := s.ViewFor("blue").Events
	s.Units[1].At, s.Units[2].At = s.Units[2].At, s.Units[1].At
	s.Units[1].Name = "调动旅"
	if !reflect.DeepEqual(before, s.ViewFor("blue").Events) {
		t.Fatal("Changing positions rewrote history")
	}
	before[0].UnitID = "changed"
	if s.Events[0].UnitID != "" {
		t.Fatal("Projected ID aliased original")
	}
}

func TestCombatUnitBarrage(t *testing.T) {
	m := suppliedField()
	m.Units[0].Kind, m.Units[1].At = "artillery", 3
	m.Units = append(m.Units, Unit{ID: "watch", Name: m.Units[0].Name, Side: "blue", Kind: "cavalry", At: 2, HP: 100, Morale: 100, Supply: 100})
	s := New(m)
	advance(t, s, 2)
	activate(t, s, "barrage", 3)
	advance(t, s, 8)
	if combatDetail(t, s, "blue", 10, 2, false, "受到己方炮击波及").UnitID != "watch" || combatDetail(t, s, "red", 10, 3, false, "受击合计").UnitID != "r" {
		t.Fatal("Wrong victim for combined fire")
	}
	seen := map[string]bool{}
	for _, e := range s.ViewFor("blue").Events {
		if e.Minute == 10 && e.From != nil {
			if *e.From == 0 && e.UnitID == "b" && strings.HasPrefix(e.Calc, "区域炮击") {
				seen["gun"] = true
			}
			if *e.From == 2 && e.UnitID == "watch" && strings.HasPrefix(e.Calc, "直射") {
				seen["watch"] = true
			}
		}
	}
	if len(seen) != 2 {
		t.Fatal("Missing direct or barrage identity")
	}
	s = New(batteryField())
	advance(t, s, 8)
	if combatDetail(t, s, "blue", 8, 4, true, "区域炮击").UnitID != "b" {
		t.Fatal("Wrong automatic gun")
	}
}

func TestCombatUnitBlind(t *testing.T) {
	var first []Event
	for _, at := range []int{4, 6} {
		m := suppliedField()
		m.Units[0].Kind, m.Units[1].At = "artillery", at
		s := New(m)
		activate(t, s, "barrage", 4)
		advance(t, s, 8)
		events := s.ViewFor("blue").Events
		for _, e := range events {
			if e.UnitID != "" || e.From != nil || e.Calc != "" {
				t.Fatal("Blind shot linked to a unit")
			}
		}
		if first != nil && !reflect.DeepEqual(first, events) {
			t.Fatal("Blind fire revealed hit status")
		}
		first = events
		if at == 4 && combatDetail(t, s, "red", 8, 4, false, "受击合计").UnitID != "r" {
			t.Fatal("Missing victim for blind impact")
		}
	}
}

func TestCombatUnitTerminalRestore(t *testing.T) {
	s := New(landField("plain", 18))
	s.Units[0].ID, s.Units[1].ID = "red_dead", "blue_dead"
	s.Units[0].HP, s.Units[1].HP = 1, 1
	advance(t, s, 5)
	if s.Winner != "draw" || len(s.Units) != 0 {
		t.Fatal("Expected simultaneous elimination")
	}
	raw, err := json.Marshal(s)
	if err != nil || !strings.Contains(string(raw), `"unitId":"blue_dead"`) {
		t.Fatal("Missing stored identifier")
	}
	var restored State
	if err = json.Unmarshal(raw, &restored); err != nil {
		t.Fatal(err)
	}
	if err = ValidateState(&restored); err != nil || !reflect.DeepEqual(restored.Events, s.Events) {
		t.Fatalf("Invalid history after restore: %v", err)
	}
	for _, side := range []string{"blue", "red", "viewer", ""} {
		count := 0
		for _, e := range restored.ViewFor(side).Events {
			if e.Audience != "" {
				t.Fatal("Audience leaked")
			}
			if e.Calc != "" {
				if e.UnitID != side+"_dead" {
					t.Fatal("Enemy identity in terminal history")
				}
				count++
			} else if e.UnitID != "" {
				t.Fatal("Linked unrelated event")
			}
		}
		if (side == "blue" || side == "red") && count != 2 || (side == "viewer" || side == "") && count != 0 {
			t.Fatal("Incorrect terminal visibility")
		}
	}
	// 同时歼灭后，禁止跨阵营挪用其他战报编号，或为一支阵亡部队伪造多个编号。
	for _, wrong := range []string{"red_dead", "extra_blue"} {
		bad := restored
		bad.Events = append([]Event(nil), restored.Events...)
		for i, e := range bad.Events {
			if e.UnitID == "blue_dead" {
				bad.Events[i].UnitID = wrong
				break
			}
		}
		if ValidateState(&bad) == nil {
			t.Fatalf("Accepted forged historical ID %q", wrong)
		}
	}
	for i := range restored.Events {
		restored.Events[i].UnitID = ""
	}
	if err = ValidateState(&restored); err != nil {
		t.Fatal(err)
	}
	raw, err = json.Marshal(restored.ViewFor("blue").Events)
	if err != nil || strings.Contains(string(raw), `"unitId"`) {
		t.Fatal("Legacy history inferred unit IDs")
	}
}

func TestCombatUnitRejectInvalid(t *testing.T) {
	s := New(landField("plain", 18))
	advance(t, s, 5)
	var good Event
	for _, e := range s.Events {
		if e.Audience == "blue" && e.From != nil {
			good = e
			break
		}
	}
	if good.UnitID != "a" {
		t.Fatal("Missing original shooter")
	}
	for i, change := range []func(*Event){
		func(e *Event) { e.UnitID = "r" },
		func(e *Event) { e.UnitID = "unknown" },
		func(e *Event) { e.UnitID = "contact:19" },
		func(e *Event) { e.UnitID = strings.Repeat("a", 49) },
		func(e *Event) { e.Audience = "red" },
		func(e *Event) { e.Audience = "private" },
		func(e *Event) { e.Audience = ""; e.Category = ""; e.From = nil; e.Calc = "" },
		func(e *Event) { e.Category = eventRecruit },
		func(e *Event) { e.Category = eventObjective },
		func(e *Event) { e.At = nil },
	} {
		e := good
		change(&e)
		s.Events = []Event{e}
		if ValidateState(s) == nil {
			t.Fatalf("Accepted invalid combat unit %d", i)
		}
		for _, side := range []string{"blue", "red", "viewer"} {
			for _, v := range s.ViewFor(side).Events {
				if v.UnitID != "" {
					t.Fatalf("Exposed invalid identifier %d", i)
				}
			}
		}
	}
}
