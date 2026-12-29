package engine

import (
	"encoding/json"
	"os"
	"reflect"
	"testing"
)

func batteryField() Scenario {
	m := suppliedField()
	m.Units[0].Kind, m.Units[1].At = "artillery", 4
	watch := m.Units[0]
	watch.ID, watch.Kind, watch.At = "watch", "cavalry", 1
	gun := m.Units[0]
	gun.ID, gun.At = "gun", 8
	m.Units = append(m.Units, watch, gun)
	return m
}

// 固定直射和既定军令的战例需要显式关闭区域炮击，避免自动选敌改变交火时序。
func disableAutoBarrages(t *testing.T, s *State) {
	t.Helper()
	for _, u := range s.Units {
		if u.Kind == "artillery" {
			if err := s.Tactic(u.Side, u.ID, "auto-barrage", 0); err != nil {
				t.Fatal(err)
			}
		}
	}
}

func TestAutoBarrageOpening(t *testing.T) {
	custom := batteryField()
	custom.Units[1].Kind = "artillery"
	maps := []Scenario{custom, DefaultScenario(), aiMeasuredField(t)}
	if os.Getenv("WARGAME_AI_EAST") == "1" {
		maps = append(maps, assaultEastMap(t))
	}
	for _, m := range maps {
		t.Run(m.Name, func(t *testing.T) {
			limit := 240
			room, err := NewWithSettlement(m, &Settlement{TimeLimit: &limit})
			if err != nil {
				t.Fatal(err)
			}
			for _, s := range []*State{room, New(m)} {
				guns := map[string]int{}
				for i, u := range s.Units {
					if u.AutoBarrage != (u.Kind == "artillery") || u.AutoAim || u.Stance != "" {
						t.Fatalf("Wrong opening fire mode for %s %s: %+v", u.Side, u.ID, u)
					}
					if u.AutoBarrage {
						guns[u.Side]++
					}
					if m.Units[i].AutoBarrage {
						t.Fatal("Opening fire setting leaked into the reusable scenario")
					}
				}
				if guns["blue"] == 0 || guns["red"] == 0 {
					t.Fatal("Expected artillery on both sides")
				}
			}
		})
	}
}

func TestAutoBarrageOpeningRestore(t *testing.T) {
	m := batteryField()
	s := New(m)
	// 关闭首炮后，另一门炮仍应自动接战。读档后不应把首炮的缺省字段解释成开启。
	activate(t, s, "auto-barrage", 0)
	var restored State
	if err := json.Unmarshal([]byte(intelJSON(t, s)), &restored); err != nil {
		t.Fatal(err)
	}
	for _, game := range []*State{s, &restored} {
		advance(t, game, 1)
		off, on := game.Units[0], game.Units[3]
		if off.AutoBarrage || off.AutoAim || off.Supply != 100 || !on.AutoBarrage || !on.AutoAim || on.Aim != 4 {
			t.Fatalf("Unexpected manual and automatic fire state: %+v %+v", off, on)
		}
	}
	if !New(m).Units[0].AutoBarrage {
		t.Fatal("Manual fire setting carried over to a new game")
	}
}

func TestAutoBarrageSelection(t *testing.T) {
	s := New(batteryField())
	send := func(cmd ArmyOrder) { t.Helper(); sendArmyOrder(t, s, "blue", cmd) }
	send(ArmyOrder{Action: "fire-off", UnitIDs: []string{"b", "gun"}})
	send(ArmyOrder{ArmyID: 1, Action: "form", UnitIDs: []string{"watch"}})
	rejectArmyMutation(t, s, "Wrong unit kind", func() error {
		return s.CommandArmy("blue", ArmyOrder{ArmyID: 1, Action: "fire-on"})
	})
	rejectArmyMutation(t, s, "Wrong unit kind", func() error { return s.Tactic("blue", "watch", "auto-barrage", 1) })
	rejectArmyMutation(t, s, "Invalid target", func() error { return s.Tactic("blue", "b", "auto-barrage", 2) })
	for _, ids := range [][]string{nil, {"b", "b"}, {"b", "r"}, {"b", "missing"}, make([]string, 65)} {
		rejectArmyMutation(t, s, "Invalid army members", func() error {
			return s.CommandArmy("blue", ArmyOrder{Action: "fire-on", UnitIDs: ids})
		})
	}
	rejectArmyMutation(t, s, "Wrong unit kind", func() error {
		return s.CommandArmy("blue", ArmyOrder{Action: "fire-on", UnitIDs: []string{"b", "watch"}})
	})
	send(ArmyOrder{ArmyID: 1, Action: "assign", UnitIDs: []string{"b"}})
	send(ArmyOrder{ArmyID: 1, Action: "fire-on"})
	if !s.Units[0].AutoBarrage || s.Units[2].AutoBarrage || s.Units[3].AutoBarrage {
		t.Fatal("Army fire control affected unrelated units")
	}
	send(ArmyOrder{Action: "fire-on", UnitIDs: []string{"b", "gun"}})
	if len(s.Armies) != 1 || s.unitArmy(&s.Units[3]) != nil || !s.Units[3].AutoBarrage {
		t.Fatal("Selection changed membership or missed independent gun")
	}
	advance(t, s, 1)
	if !s.Units[0].AutoAim || s.Units[3].AutoAim || s.Units[3].Supply != 100 {
		t.Fatal("Multiple guns reserved the same target")
	}
	send(ArmyOrder{ArmyID: 1, Action: "fire-off"})
	if s.Units[0].AutoAim || s.Units[0].Supply != 75 || !s.Units[3].AutoBarrage {
		t.Fatal("Disabling army fire changed supply or independent settings")
	}
	advance(t, s, 1)
	if !s.Units[3].AutoAim {
		t.Fatal("Cancelled target remained reserved")
	}
	send(ArmyOrder{Action: "fire-off", UnitIDs: []string{"b", "gun"}})
	if s.Units[3].AutoAim || s.Units[3].AutoBarrage || s.Units[3].ReadyAt != 61 {
		t.Fatal("Bulk disable did not preserve cooldown")
	}
}

func TestAutoBarrageImpact(t *testing.T) {
	for _, tc := range []struct {
		name             string
		watch, enemy, hp int
	}{
		{"hit", 1, 4, 71}, {"fog", 16, 4, 100}, {"friendly", 3, 4, 100}, {"vacated", 1, 5, 100}, {"occupied", 4, 5, 100},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s := New(batteryField())
			activate(t, s, "auto-barrage", 1)
			advance(t, s, 7)
			if u := s.Units[0]; !u.AutoAim || u.Aim != 4 || u.Until != 8 || u.ReadyAt != 60 || u.Supply != 75 || s.Units[1].HP != 100 {
				t.Fatalf("Invalid automatic preparation: %+v", u)
			}
			s.Units[2].At, s.Units[1].At = tc.watch, tc.enemy
			advance(t, s, 1)
			if u := s.Units[0]; u.AutoAim || !u.AutoBarrage || u.Stance != "" || u.Supply != 75 || s.Units[1].HP != tc.hp || s.Units[2].HP != 100 {
				t.Fatalf("Unexpected impact: %+v", s.Units)
			}
		})
	}
}

func TestAutoBarrageManualPriority(t *testing.T) {
	s := New(batteryField())
	disableAutoBarrages(t, s)
	activate(t, s, "auto-barrage", 1)
	advance(t, s, 3)
	rejectArmyMutation(t, s, "Barrage out of range", func() error { return s.Tactic("blue", "b", "barrage", 1) })
	if s.Vision("blue")[32] {
		t.Fatal("Expected hidden manual target")
	}
	activate(t, s, "barrage", 32)
	activate(t, s, "auto-barrage", 0)
	if u := s.Units[0]; u.AutoAim || u.Aim != 32 || u.Until != 11 || u.ReadyAt != 63 || u.Supply != 75 {
		t.Fatalf("Manual override charged twice or lost its aim: %+v", u)
	}
	advance(t, s, 8)
	if s.Units[1].HP != 100 {
		t.Fatal("Automatic target fired after manual override")
	}
	s = New(batteryField())
	activate(t, s, "auto-barrage", 1)
	advance(t, s, 1)
	activate(t, s, "cancel", -1)
	if u := s.Units[0]; u.AutoBarrage || u.AutoAim || u.Stance != "" || u.Supply != 75 || u.ReadyAt != 60 {
		t.Fatal("Manual cancellation failed to disable automatic fire")
	}
}

func TestAutoBarrageMovementAndFog(t *testing.T) {
	s := New(batteryField())
	s.Units[3].At = 16
	issue(t, s, 0, 9)
	activate(t, s, "auto-barrage", 1)
	advance(t, s, 3)
	if u := s.Units[0]; u.Progress == 0 || u.AutoAim || len(u.Path) == 0 {
		t.Fatal("Automatic barrage interrupted march")
	}
	s.Units[1].At = 3
	advance(t, s, 2)
	if u := s.Units[0]; u.AutoAim || len(u.Path) == 0 || u.Path[len(u.Path)-1] != 9 || s.Units[1].HP == 100 {
		t.Fatal("Independent gun lost its order or failed to return direct fire")
	}
	activate(t, s, "withdraw", 8)
	advance(t, s, 1)
	if u := s.Units[0]; u.AutoAim || u.Stance != "withdraw" || u.Progress == 0 {
		t.Fatal("Withdrawal interrupted")
	}
	m := batteryField()
	m.Units[2].At = 16
	a := New(m)
	m.Units[1].At = 7
	b := New(m)
	for _, v := range []*State{a, b} {
		activate(t, v, "auto-barrage", 1)
		advance(t, v, 10)
	}
	if !reflect.DeepEqual(a.ViewFor("blue"), b.ViewFor("blue")) || a.Units[0].ReadyAt != 0 {
		t.Fatal("Automatic targeting used hidden enemies")
	}
}

func TestAutoBarrageLockedArmyPath(t *testing.T) {
	for _, manual := range []bool{true, false} {
		m := batteryField()
		m.Units[3].At = 16
		s := New(m)
		sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 1, Action: "attack", UnitIDs: []string{"b"}, Line: []int{40}})
		if manual {
			issue(t, s, 0, 9)
		}
		u := &s.Units[0]
		if len(u.Path) == 0 {
			t.Fatal("Expected an active route before contact")
		}
		original := append([]int(nil), u.Path...)
		s.Units[1].At = 3
		activate(t, s, "auto-barrage", 1)
		advance(t, s, 1)
		if manual {
			if u.AutoAim || !reflect.DeepEqual(u.Path, original) || u.Supply != 100 {
				t.Fatal("Automatic fire replaced a manually controlled army member's route")
			}
			s.Units[1].At = 4
			advance(t, s, 5)
			if u.Progress == 0 || !reflect.DeepEqual(u.Path, original) {
				t.Fatal("Manual route failed to resume after contact ended")
			}
		} else if !u.AutoAim || u.Aim != 3 || len(u.Path) != 0 {
			t.Fatal("Army-controlled gun failed to prepare a barrage after contact")
		}
	}
}

func TestAutoBarragePriority(t *testing.T) {
	m := batteryField()
	m.Units[1].At = 3
	m.Units[2].At = 16
	m.Units = m.Units[:3]
	m.Cells[1] = Cell{Terrain: "town", Objective: true, Owner: "blue"}
	m.Cells[4] = Cell{Terrain: "town", Objective: true, Owner: "blue"}
	for i, at := range []int{24, 32} {
		u := m.Units[1]
		u.ID, u.At = []string{"r2", "r3"}[i], at
		m.Units = append(m.Units, u)
	}
	s := New(m)
	gun := &s.Units[0]
	visible := s.Vision("blue")
	if got := s.autoBarrageTarget(gun, visible); got != 32 {
		t.Fatalf("Expected safe target away from friendly observer, got %d", got)
	}
	s.Units[2].At = 8
	visible = s.Vision("blue")
	if got := s.autoBarrageTarget(gun, visible); got != 24 {
		t.Fatalf("Expected nearest cluster center, got %d", got)
	}
	visible[32] = false
	if got := s.autoBarrageTarget(gun, visible); got != 3 {
		t.Fatalf("Hidden support changed equal-distance tie, got %d", got)
	}
}

func TestAutoBarrageCooldownAndPlan(t *testing.T) {
	s := New(batteryField())
	sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 1, Action: "defend", UnitIDs: []string{"b"}, Line: []int{0}})
	activate(t, s, "auto-barrage", 1)
	advance(t, s, 60)
	if u := s.Units[0]; u.AutoAim || u.ReadyAt != 60 || len(s.Armies[0].Manual) != 0 || s.Armies[0].Mode != "defend" {
		t.Fatal("Automatic fire restarted early or interrupted army control")
	}
	advance(t, s, 1)
	if u := s.Units[0]; !u.AutoAim || u.ReadyAt != 120 || u.Until != 68 {
		t.Fatalf("Automatic fire did not restart after cooldown: %+v", u)
	}
}
