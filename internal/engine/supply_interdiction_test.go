package engine

import (
	"reflect"
	"testing"
)

// 河面只留十九号桥。蓝军从南岸二十六号据点向北岸零号格补给。
func supplyCrossing(north, south int) Scenario {
	m := testBoard()
	for at := 16; at < 24; at++ {
		m.Cells[at].Terrain = "river"
	}
	m.Cells[19].Terrain = "bridge"
	m.Cells[27].Objective = false
	// 使用平原据点供给，不给蓝军额外的城镇哨戒视野。
	m.Cells[26] = Cell{Terrain: "plain", Objective: true, Owner: "blue"}
	m.Cells[28] = Cell{Terrain: "town", Objective: true, Owner: "red"}
	m.Units[1].At = north
	second := m.Units[1]
	second.ID, second.At = "reserve", south
	m.Units = append(m.Units, second)
	return m
}

func TestSupplyInterdiction(t *testing.T) {
	for _, tc := range []struct {
		name   string
		change func(*Scenario)
		cut    bool
	}{
		{"two flanks", nil, true},
		{"one flank", func(m *Scenario) { m.Units = m.Units[:2] }, false},
		{"second out of reach", func(m *Scenario) { m.Units[2].At = 35 }, false},
		{"alternate crossing", func(m *Scenario) { m.Cells[23].Terrain = "bridge" }, false},
		{"friendly objective", func(m *Scenario) { m.Cells[19].Objective, m.Cells[19].Owner = true, "blue" }, false},
		{"neutral objective", func(m *Scenario) { m.Cells[19].Objective = true }, true},
		{"road", func(m *Scenario) { m.Cells[19].Road = true }, true},
		{"enemy occupation", func(m *Scenario) {
			m.Units = m.Units[:2]
			m.Units[1].At = 19
		}, true},
		{"reverse sides", func(m *Scenario) {
			m.Units[0].Side, m.Units[1].Side, m.Units[2].Side = "red", "blue", "blue"
			m.Cells[26].Owner, m.Cells[28].Owner = "red", "blue"
		}, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			m := supplyCrossing(10, 27)
			if tc.change != nil {
				tc.change(&m)
			}
			if err := Validate(m); err != nil {
				t.Fatal(err)
			}
			s := New(m)
			if s.Units[0].CutOff != tc.cut {
				t.Fatalf("Expected cut off=%t, got %+v", tc.cut, s.Units[0])
			}
		})
	}
}

func TestSupplyInterdictionWithdrawal(t *testing.T) {
	s := New(supplyCrossing(10, 27))
	s.Units[0].Supply, s.Units[0].Morale = 80, 75
	issue(t, s, 2, 35)
	advance(t, s, 23)
	if u := s.Units[0]; !u.CutOff || u.Supply != 76 || u.Morale != 75 {
		t.Fatalf("Unexpected isolated recovery: %+v", u)
	}
	advance(t, s, 1)
	if s.Units[2].At != 35 || s.Units[0].CutOff {
		t.Fatal("Supply did not resume when one flank left the crossing")
	}
	advance(t, s, 1)
	if u := s.Units[0]; u.Supply != 78 || u.Morale != 77 {
		t.Fatalf("Recovery failed after reopening the crossing: %+v", u)
	}
}

func TestSupplyInterdictionFriendlyRelief(t *testing.T) {
	// 西侧敌军占住十八号格，东南侧敌军占二十七号格，北岸援军可从十一号格入桥。
	m := supplyCrossing(18, 27)
	m.Cells[18].Terrain = "plain"
	guard := m.Units[0]
	guard.ID, guard.At = "guard", 11
	m.Units = append(m.Units, guard)
	if err := Validate(m); err != nil {
		t.Fatal(err)
	}
	s := New(m)
	issue(t, s, 3, 19)
	advance(t, s, 23)
	if !s.Units[0].CutOff || s.Units[3].At != 11 {
		t.Fatal("An approaching guard opened the supply line too early")
	}
	advance(t, s, 1)
	if s.Units[3].At != 19 || s.Units[0].CutOff || s.Units[3].CutOff || s.Units[1].At != 18 || s.Units[2].At != 27 {
		t.Fatal("A friendly bridge guard did not restore supply under pressure")
	}
}

func TestSupplyInterdictionCombatLoss(t *testing.T) {
	// 非整五分钟落弹，敌军减员后无需等到下一次例行补给检查。
	m := supplyCrossing(10, 27)
	m.Units[0].Kind = "artillery"
	m.Units[1].HP = 1
	s := New(m)
	activate(t, s, "barrage", 10)
	advance(t, s, 7)
	if !s.Units[0].CutOff {
		t.Fatal("Supply resumed before a flank was destroyed")
	}
	advance(t, s, 1)
	if len(s.Units) != 2 || s.Units[0].CutOff || s.Units[1].At != 27 {
		t.Fatal("Eliminating a single flank did not immediately restore supply")
	}
}

func TestSupplyInterdictionFog(t *testing.T) {
	a, b := New(supplyCrossing(10, 27)), New(supplyCrossing(11, 27))
	for _, s := range []*State{a, b} {
		view := s.ViewFor("blue")
		if len(view.Units) != 1 || !view.Units[0].CutOff || len(view.Contacts) != 0 {
			t.Fatalf("Unexpected friendly view: %+v", view.Units)
		}
	}
	if !reflect.DeepEqual(a.ViewFor("blue"), b.ViewFor("blue")) {
		t.Fatal("Supply exposed the position of a hidden enemy")
	}
	// 相同视野内只允许本方断供标记改变，不添加敌情、坐标或战报。
	free := New(supplyCrossing(10, 35)).ViewFor("blue")
	blocked := a.ViewFor("blue")
	blocked.Units[0].CutOff = false
	if !reflect.DeepEqual(blocked, free) {
		t.Fatal("Hidden interdiction disclosed more than the supply flag")
	}
}
