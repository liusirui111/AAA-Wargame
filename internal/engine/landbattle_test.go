package engine

import (
	"bytes"
	"encoding/json"
	"reflect"
	"testing"
)

// 以第十九格为目标，十八和十号格在同一侧，二十号格在相反方向。
func landField(terrain string, troops ...int) Scenario {
	m := suppliedField()
	m.Cells[19].Terrain = terrain
	m.Units[1].At = 19
	blue := m.Units[0]
	m.Units = m.Units[1:]
	for i, at := range troops {
		blue.At, blue.ID = at, string(rune('a'+i))
		m.Units = append(m.Units, blue)
	}
	return m
}

func TestLandFrontage(t *testing.T) {
	for terrain, width := range map[string]int{"plain": 3, "forest": 2, "town": 2, "trench": 2, "hill": 2, "bridge": 1} {
		t.Run(terrain, func(t *testing.T) {
			s := New(landField(terrain, 18, 10, 20, 11))
			s.Units[2].Disruption = 20
			info := s.BattleReadout("blue")
			if len(info) != 4 {
				t.Fatalf("Expected four attacks, got %+v", info)
			}
			support := 0
			for _, shot := range info {
				if shot.Width != width || shot.At != 19 || shot.Combined {
					t.Fatalf("Unexpected frontage: %+v", shot)
				}
				if shot.Supporting {
					support++
					if shot.Power != 54 {
						t.Fatalf("Support efficiency: %+v", shot)
					}
				}
			}
			if support != 4-width || !info[1].Supporting {
				t.Fatalf("Front ranks failed to favor fresh troops: %+v", info)
			}
		})
	}
}

func TestLandDirectionsAndGuns(t *testing.T) {
	for _, tc := range []struct {
		name        string
		wing        int
		flank       bool
		power, loss int
	}{
		{"one-side", 10, false, 115, 13 + 11 + 17},
		{"opposed", 20, true, 135, 16 + 13 + 17},
	} {
		t.Run(tc.name, func(t *testing.T) {
			m := landField("plain", 18, tc.wing, 17)
			m.Units[2].Kind, m.Units[3].Kind = "cavalry", "artillery"
			s := New(m)
			info := s.BattleReadout("blue")
			if len(info) != 3 || !info[0].Combined || info[0].Flank != tc.flank || info[0].Power != tc.power ||
				!info[1].Combined || info[1].Flank != tc.flank || info[1].Power != tc.power ||
				!info[2].Combined || info[2].Flank || info[2].Supporting || info[2].Power != 115 {
				t.Fatalf("Direction or coordination mismatch: %+v", info)
			}
			advance(t, s, 5)
			if s.Units[0].HP != 100-tc.loss {
				t.Fatalf("Live fire diverged from displayed factors: %+v", s.Units)
			}
		})
	}
	m := landField("bridge", 18, 17, 21)
	m.Units[2].Kind, m.Units[3].Kind = "artillery", "artillery"
	s := New(m)
	info := s.BattleReadout("blue")
	if len(info) != 3 {
		t.Fatalf("Expected two guns and one rifle unit: %+v", info)
	}
	for _, shot := range info {
		if !shot.Combined || shot.Flank || shot.Supporting {
			t.Fatalf("Artillery consumed frontage or created a flank: %+v", shot)
		}
	}
}

func TestLandDoctrine(t *testing.T) {
	for _, tc := range []struct {
		mode                         string
		power, loss, supply, fatigue int
	}{
		{"balanced", 100, 12, 3, 3},
		{"assault", 120, 14, 5, 6},
		{"careful", 85, 10, 2, 1},
	} {
		t.Run(tc.mode, func(t *testing.T) {
			s := New(landField("plain", 18))
			sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 1, Action: "form", UnitIDs: []string{"a"}})
			sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 1, Action: "doctrine-" + tc.mode})
			if info := s.BattleReadout("blue"); len(info) != 1 || info[0].Power != tc.power {
				t.Fatalf("Incorrect doctrine: %+v", info)
			}
			advance(t, s, 5)
			if u := s.Units[1]; u.Supply != 100-tc.supply || u.Disruption != tc.fatigue+4 || s.Units[0].HP != 100-tc.loss {
				t.Fatalf("Incorrect combat costs: %+v", s.Units)
			}
		})
	}
	s := New(landField("plain", 18))
	s.Units[1].Disruption = 75
	if got := s.BattleReadout("blue")[0].Power; got != 75 {
		t.Fatalf("Unexpected low-organization efficiency: %d", got)
	}
	advance(t, s, 5)
	if s.Units[0].HP != 91 {
		t.Fatal("Missing organization penalty")
	}
}

func TestLandReadoutPrivacy(t *testing.T) {
	m := landField("plain", 18)
	v := m.Units[0]
	v.ID, v.At, v.HP = "screen", 17, 81
	m.Units = append(m.Units, v)
	first := New(m)
	first.Units[1].Progress = 0.4
	first.Units[1].Fighting = false
	before, _ := json.Marshal(first)
	info := first.BattleReadout("blue")
	after, _ := json.Marshal(first)
	if len(info) != 1 || !bytes.Equal(before, after) || len(first.BattleReadout("guest")) != 0 {
		t.Fatal("Readout changed state or disclosed orders to an observer")
	}
	m.Units[0].HP, m.Units[2].HP = 80, 100
	m.Units[0].Disruption, m.Units[0].General, m.Units[0].XP = 79, 2, 100
	v.ID, v.At, v.Kind = "hidden", 21, "artillery"
	m.Units = append([]Unit{v}, m.Units...)
	second := New(m)
	if second.Vision("blue")[21] || !reflect.DeepEqual(info, second.BattleReadout("blue")) {
		t.Fatal("Enemy private properties affected readout")
	}
	view := second.ViewFor("blue")
	if !reflect.DeepEqual(info, view.Battles) || !reflect.DeepEqual(info, view.BattleReadout("blue")) {
		t.Fatal("Player-visible data could not reproduce live fire decisions")
	}
	if targets := second.contacts(); second.Units[targets[2]].At != info[0].At {
		t.Fatal("Live selection used private information")
	}
	second.Winner = "blue"
	if len(second.BattleReadout("blue")) != 0 {
		t.Fatal("Combat forecast after victory")
	}
}

func TestLandBridgePressureAndLogistics(t *testing.T) {
	for _, tc := range []struct {
		terrain string
		stress  int
	}{{"plain", 7}, {"bridge", 10}} {
		s := New(landField(tc.terrain, 18))
		advance(t, s, 5)
		if s.Units[0].Disruption != tc.stress {
			t.Fatalf("Unexpected fatigue on %s: %+v", tc.terrain, s.Units[0])
		}
	}
	s := New(landField("plain", 18))
	sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 1, Action: "form", UnitIDs: []string{"a"}})
	sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 1, Action: "appoint", General: 3})
	sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 1, Action: "doctrine-careful"})
	advance(t, s, 5)
	if s.Units[1].Supply != 99 {
		t.Fatal("Quartermaster allowed free fire")
	}
	s.Units[1].Supply = 0
	advance(t, s, 5)
	if s.Units[1].Supply != 0 {
		t.Fatal("Careful fire generated supply")
	}
}
