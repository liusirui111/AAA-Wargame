package engine

import (
	"encoding/json"
	"reflect"
	"slices"
	"testing"
)

func returningOrder(id string) ArmyOrder {
	return ArmyOrder{ArmyID: 1, Action: "return-unit", UnitIDs: []string{id}}
}

func TestReturnUnitKeepsOtherOrders(t *testing.T) {
	for _, mode := range []string{"defend", "attack"} {
		t.Run(mode, func(t *testing.T) {
			m := commandField()
			extra := m.Units[0]
			extra.ID, extra.At = "extra", 32
			m.Units = append(m.Units, extra)
			s := New(m)
			sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 1, Action: "defend", UnitIDs: []string{"b", "reserve", "extra"}, Line: []int{9, 10, 11}})
			if mode == "attack" {
				sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 1, Action: "attack", Line: []int{18, 19, 20}})
			}
			sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 1, Action: "queue-defend", Line: []int{24, 25}})
			sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 1, Action: "queue-attack", Line: []int{35, 36}})
			issue(t, s, 0, 1)
			issue(t, s, 2, 17)
			for _, id := range []string{"b", "reserve"} {
				if err := s.Tactic("blue", id, "waypoint", 2); err != nil {
					t.Fatal(err)
				}
			}
			s.Step("")
			before := s.ViewFor("blue")
			enemy := s.ViewFor("red")
			sendArmyOrder(t, s, "blue", returningOrder("b"))
			a, u := s.Armies[0], s.Units[0]
			at, assigned := a.Targets["b"]
			if !assigned || !slices.Contains(a.currentLine(), at) || at == a.Targets["extra"] ||
				len(u.Path) == 0 || u.Path[len(u.Path)-1] != at || len(u.Waypoints) != 0 || u.Progress != 0 {
				t.Fatalf("Missing individual deployment: %+v, %+v", a, u)
			}
			// 去掉允许变化的归队部队、手操标记、目标和派生进度，其余军令应完全一致。
			after := s.ViewFor("blue")
			want := before.Armies[0]
			want.Manual, want.Progress = []string{"reserve"}, nil
			want.Targets["b"] = at
			after.Armies[0].Progress = nil
			if !reflect.DeepEqual(want, after.Armies[0]) || !reflect.DeepEqual(before.Units[1:], after.Units[1:]) ||
				!reflect.DeepEqual(enemy, s.ViewFor("red")) {
				t.Fatal("Return changed another order, plan, queue or opposing view")
			}
			rejectArmyMutation(t, s, "Invalid army members", func() error { return s.CommandArmy("blue", returningOrder("b")) })
		})
	}
}

func TestReturnUnitPausedAndArtillery(t *testing.T) {
	m := commandField()
	m.Units[0].Kind = "artillery"
	s := New(m)
	send := func(cmd ArmyOrder) { t.Helper(); sendArmyOrder(t, s, "blue", cmd) }
	send(ArmyOrder{ArmyID: 1, Action: "attack", Line: []int{19, 20}, UnitIDs: []string{"b", "reserve"}})
	send(ArmyOrder{ArmyID: 1, Action: "queue-defend", Line: []int{12}})
	send(ArmyOrder{ArmyID: 1, Action: "pause"})
	activate(t, s, "auto-barrage", 1)
	issue(t, s, 0, 1)
	activate(t, s, "waypoint", 2)
	send(returningOrder("b"))
	raw, err := json.Marshal(s)
	if err != nil {
		t.Fatal(err)
	}
	var restored State
	if err := json.Unmarshal(raw, &restored); err != nil {
		t.Fatal(err)
	}
	advance(t, &restored, 10)
	a, u := restored.Armies[0], restored.Units[0]
	if !a.Paused || len(a.Queue) != 1 || a.Manual != nil || len(a.Targets) != 0 || !u.AutoBarrage ||
		u.At != 0 || u.Progress != 0 || len(u.Path) != 0 || len(u.Waypoints) != 0 {
		t.Fatalf("Paused return changed orders or started marching: %+v, %+v", a, u)
	}
	sendArmyOrder(t, &restored, "blue", ArmyOrder{ArmyID: 1, Action: "resume"})
	if _, ok := restored.Armies[0].Targets["b"]; !ok || !restored.Units[0].AutoBarrage {
		t.Fatal("Returned artillery failed to resume automatic deployment")
	}
	activate(t, &restored, "barrage", 3)
	gun := restored.Units[0]
	sendArmyOrder(t, &restored, "blue", returningOrder("b"))
	if !reflect.DeepEqual(gun, restored.Units[0]) || len(restored.Armies[0].Manual) != 0 {
		t.Fatal("Returning artillery interrupted active fire")
	}
}

func TestReturnUnitRejections(t *testing.T) {
	s := New(commandField())
	sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 1, Action: "defend", Line: []int{9}, UnitIDs: []string{"b"}})
	sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 2, Action: "form", UnitIDs: []string{"reserve"}})
	sendArmyOrder(t, s, "red", ArmyOrder{ArmyID: 1, Action: "defend", Line: []int{46}, UnitIDs: []string{"r"}})
	issue(t, s, 0, 1)
	issue(t, s, 1, 45)
	for _, tc := range []struct {
		side string
		cmd  ArmyOrder
		want string
	}{
		{"red", returningOrder("b"), "Invalid army members"},
		{"blue", returningOrder("r"), "Invalid army members"},
		{"blue", returningOrder("missing"), "Invalid army members"},
		{"blue", returningOrder("reserve"), "Invalid army members"},
		{"blue", returningOrder(""), "Invalid army members"},
		{"blue", ArmyOrder{Action: "return-unit", UnitIDs: []string{"b"}}, "Invalid army"},
		{"blue", ArmyOrder{ArmyID: 3, Action: "return-unit", UnitIDs: []string{"b"}}, "Army not found"},
		{"blue", ArmyOrder{ArmyID: 2, Action: "return-unit", UnitIDs: []string{"reserve"}}, "No active plan"},
		{"blue", ArmyOrder{ArmyID: 1, Action: "return-unit"}, "Invalid army members"},
		{"blue", ArmyOrder{ArmyID: 1, Action: "return-unit", UnitIDs: []string{"b", "b"}}, "Invalid army members"},
		{"blue", ArmyOrder{ArmyID: 1, Action: "return-unit", UnitIDs: []string{"b"}, Line: []int{1}}, "Invalid army order"},
		{"blue", ArmyOrder{ArmyID: 1, Action: "return-unit", UnitIDs: []string{"b"}, General: 1}, "Invalid army order"},
	} {
		rejectArmyMutation(t, s, tc.want, func() error { return s.CommandArmy(tc.side, tc.cmd) })
	}
	run := func() error { return s.CommandArmy("blue", returningOrder("b")) }
	activate(t, s, "withdraw", 1)
	rejectArmyMutation(t, s, "Unit withdrawing", run)
	s.Units[0].Disruption = 100
	s.startRegroup()
	s.routeBrokenUnits()
	rejectArmyMutation(t, s, "Unit routed", run)
	s.Cells[0] = Cell{Terrain: "town", Objective: true, Owner: "blue"}
	s.routeBrokenUnits()
	rejectArmyMutation(t, s, "Unit regrouping", run)
}
