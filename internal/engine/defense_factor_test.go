package engine

import (
	"encoding/json"
	"fmt"
	"reflect"
	"strings"
	"testing"
)

const defenseNote = "本部防御指挥官使所受火力 ×85%（已计入合计，逐次取整，每次最低 1 点）"

func TestDefenseFactorIncoming(t *testing.T) {
	// 各格均为平原。满补给炮击中心为三十四点，邻格十六点；步兵直射十二点。
	// 混合时分别取整后相加，不能对合计再乘一次，也不能根据损失倒推来源。
	for _, tc := range []struct {
		name                string
		direct, barrage     bool
		aim, general, total int
	}{
		{"direct", true, false, 0, 2, 10},
		{"center", false, true, 3, 2, 28},
		{"ring", false, true, 4, 2, 13},
		{"mixed", true, true, 3, 2, 38},
		{"mixedRing", true, true, 4, 2, 23},
		{"noGeneral", true, true, 3, 0, 46},
		{"offense", true, true, 3, 1, 46},
		{"supply", true, true, 3, 3, 46},
		{"minimum", false, true, 3, 2, 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			m := suppliedField()
			m.Units[0].Kind, m.Units[1].At = "artillery", 3
			m.Units = append(m.Units, Unit{ID: "forward", Name: "前卫", Side: "blue", Kind: "infantry", At: 2, HP: 100, Morale: 100, Supply: 100})
			s := New(m)
			s.Minute = 10
			s.Units[1].General = tc.general
			if tc.name == "minimum" {
				s.Units[0].HP = 1
			}
			targets := []int{-1, -1, -1}
			if tc.direct {
				targets[2] = 1
			}
			if tc.barrage {
				s.Units[0].Stance, s.Units[0].Until, s.Units[0].Aim = "barrage", 10, tc.aim
			}
			s.battle(targets, nil)
			e := combatDetail(t, s, "red", 10, 3, false, fmt.Sprintf("受击合计 %d，", tc.total))
			if s.Units[1].HP != 100-tc.total || s.Casualties.Red.HP != tc.total {
				t.Fatal("Changed damage")
			}
			if (tc.general == 2) != (strings.Count(e.Calc, defenseNote) == 1) || tc.general != 2 && strings.Contains(e.Calc, "防御指挥官") {
				t.Fatal("Incorrect defense factor", e.Calc)
			}
			if strings.Contains(e.Calc, "蓝军") || strings.Contains(e.Calc, "前卫") || strings.Contains(e.Calc, "直射") || strings.Contains(e.Calc, "炮击") || strings.Contains(e.Calc, "经验") || e.From != nil {
				t.Fatal("Incoming report exposed firing source")
			}
			for _, side := range []string{"blue", "viewer", ""} {
				for _, v := range s.ViewFor(side).Events {
					if strings.Contains(v.Calc, defenseNote) {
						t.Fatal("Foreign defense detail")
					}
				}
			}
		})
	}
}

func TestDefenseFactorAppointmentAndRestore(t *testing.T) {
	s := New(landField("plain", 18))
	run := func(order ArmyOrder) {
		if err := s.CommandArmy("red", order); err != nil {
			t.Fatal(err)
		}
	}
	run(ArmyOrder{Action: "form", ArmyID: 1, UnitIDs: []string{"r"}})
	run(ArmyOrder{Action: "appoint", ArmyID: 1, General: 2})
	advance(t, s, 5)
	first := combatDetail(t, s, "red", 5, 19, false, defenseNote)
	run(ArmyOrder{Action: "appoint", ArmyID: 1, General: 1})
	advance(t, s, 5)
	second := combatDetail(t, s, "red", 10, 19, false, "受击合计")
	if strings.Contains(second.Calc, defenseNote) {
		t.Fatal("Stale appointment")
	}
	run(ArmyOrder{Action: "appoint", ArmyID: 1, General: 2})
	raw, err := json.Marshal(s)
	if err != nil {
		t.Fatal(err)
	}
	var copy State
	if err := json.Unmarshal(raw, &copy); err != nil {
		t.Fatal(err)
	}
	if err := ValidateState(&copy); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(combatDetail(t, &copy, "red", 5, 19, false), first) || !reflect.DeepEqual(combatDetail(t, &copy, "red", 10, 19, false), second) {
		t.Fatal("Historic defense modifier changed")
	}
	advance(t, &copy, 5)
	combatDetail(t, &copy, "red", 15, 19, false, defenseNote)
}

func TestDefenseFactorFriendlyAndTerminal(t *testing.T) {
	m := suppliedField()
	m.Units[0].Kind, m.Units[1].At = "artillery", 3
	m.Units = append(m.Units, Unit{ID: "watch", Name: "观察哨", Side: "blue", Kind: "cavalry", At: 2, HP: 100, Supply: 100, Morale: 100})
	s := New(m)
	s.Units[2].General = 2
	advance(t, s, 2)
	activate(t, s, "barrage", 3)
	advance(t, s, 8)
	combatDetail(t, s, "blue", 10, 2, false, friendlyBarrageNote, defenseNote)
	checkFriendlyNote(t, s, "blue", 2, true)
	end := New(landField("plain", 18))
	end.Units[0].General = 2
	end.Units[0].HP, end.Units[1].HP = 1, 1
	advance(t, end, 5)
	if end.Winner != "draw" {
		t.Fatal("Expected terminal draw")
	}
	combatDetail(t, end, "red", 5, 19, false, defenseNote, "部队被歼灭")
	for _, side := range []string{"blue", "viewer", ""} {
		for _, e := range end.ViewFor(side).Events {
			if strings.Contains(e.Calc, defenseNote) {
				t.Fatal("Terminal leak")
			}
		}
	}
}
