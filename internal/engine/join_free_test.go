package engine

import (
	"reflect"
	"slices"
	"testing"
)

func joinFreeOrder(army int, ids ...string) ArmyOrder {
	return ArmyOrder{ArmyID: army, Action: "join-free", UnitIDs: ids}
}

func TestJoinFreeMarchAndReturn(t *testing.T) {
	s := New(musterBoard())
	startMuster(t, s, "blue", 1)
	at := 10
	if err := s.SetRally("blue", 1, 45, &at); err != nil {
		t.Fatal(err)
	}
	advance(t, s, 45)
	id := s.Units[2].ID
	if err := s.Tactic("blue", id, "waypoint", 11); err != nil {
		t.Fatal(err)
	}
	send := func(cmd ArmyOrder) { t.Helper(); sendArmyOrder(t, s, "blue", cmd) }
	send(ArmyOrder{ArmyID: 1, Action: "defend", UnitIDs: []string{"b"}, Line: []int{17, 18}})
	send(ArmyOrder{ArmyID: 1, Action: "queue-attack", Line: []int{20, 21}})
	send(ArmyOrder{ArmyID: 1, Action: "appoint", General: 2})
	advance(t, s, 2)
	before, enemy := s.ViewFor("blue"), s.ViewFor("red")
	if before.Units[1].Progress == 0 || len(before.Units[1].Waypoints) != 1 {
		t.Fatal("Expected a marching reinforcement with a queued waypoint")
	}
	send(joinFreeOrder(1, id))
	want := before.Armies[0]
	want.Members = append(want.Members, id)
	want.Manual = []string{id}
	before.Units[1].General = 2
	if !reflect.DeepEqual(before.Units, s.ViewFor("blue").Units) || !reflect.DeepEqual(want, s.ViewFor("blue").Armies[0]) ||
		!reflect.DeepEqual(enemy, s.ViewFor("red")) {
		t.Fatal("Joining changed routes, queued tasks or opposing view")
	}
	// 跨过一次自动调度仍要继续集结，玩家明确归队才放弃原路线。
	advance(t, s, 3)
	if !slices.Equal(s.Units[2].Path, before.Units[1].Path) || !slices.Equal(s.Units[2].Waypoints, []int{11}) {
		t.Fatal("Periodic deployment took over the reinforcement")
	}
	original := s.ViewFor("blue")
	send(ArmyOrder{ArmyID: 1, Action: "return-unit", UnitIDs: []string{id}})
	a := s.Armies[0]
	if _, ok := a.Targets[id]; !ok || len(a.Manual) != 0 || len(s.Units[2].Waypoints) != 0 ||
		!reflect.DeepEqual(s.Units[0], original.Units[0]) || !reflect.DeepEqual(a.Queue, original.Armies[0].Queue) {
		t.Fatal("Returning the reinforcement altered existing orders")
	}
}

func TestJoinFreeDeployment(t *testing.T) {
	for _, mode := range []string{"idle", "paused", "attack", "defend", "tactic"} {
		t.Run(mode, func(t *testing.T) {
			s := New(commandField())
			send := func(cmd ArmyOrder) { t.Helper(); sendArmyOrder(t, s, "blue", cmd) }
			send(ArmyOrder{ArmyID: 1, Action: "form", UnitIDs: []string{"b"}})
			if mode != "idle" {
				action := "defend"
				if mode == "attack" {
					action = "attack"
				}
				send(ArmyOrder{ArmyID: 1, Action: action, Line: []int{10, 11}})
			}
			switch mode {
			case "paused":
				send(ArmyOrder{ArmyID: 1, Action: "pause"})
			case "idle":
				issue(t, s, 2, 17)
			case "tactic":
				if err := s.Tactic("blue", "reserve", "dig", -1); err != nil {
					t.Fatal(err)
				}
			}
			s.Step("")
			before := s.ViewFor("blue")
			send(joinFreeOrder(1, "reserve"))
			a, u := s.Armies[0], s.Units[2]
			if !slices.Equal(a.Members, []string{"b", "reserve"}) || !reflect.DeepEqual(before.Units[0], s.Units[0]) ||
				a.Targets["b"] != before.Armies[0].Targets["b"] {
				t.Fatal("Existing defender was reassigned")
			}
			if mode == "attack" || mode == "defend" {
				if at, ok := a.Targets["reserve"]; !ok || at == a.Targets["b"] || len(u.Path) == 0 || u.Path[len(u.Path)-1] != at {
					t.Fatal("Idle reinforcement was not deployed separately")
				}
			} else if !reflect.DeepEqual(before.Units[1], u) || a.Paused != (mode == "paused") ||
				slices.Contains(a.Manual, "reserve") != (mode == "tactic") {
				t.Fatal("Joining interrupted an existing order or started a paused plan")
			}
		})
	}
}

func TestJoinFreeRejections(t *testing.T) {
	s := New(commandField())
	sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 1, Action: "form", UnitIDs: []string{"b"}})
	sendArmyOrder(t, s, "red", ArmyOrder{ArmyID: 1, Action: "form", UnitIDs: []string{"r"}})
	reject := func(cmd ArmyOrder, want string) {
		t.Helper()
		rejectArmyMutation(t, s, want, func() error { return s.CommandArmy("blue", cmd) })
	}
	for _, ids := range [][]string{nil, {""}, {"b"}, {"r"}, {"missing"}, {"reserve", "reserve"}, {"reserve", "b"}} {
		reject(joinFreeOrder(1, ids...), "Invalid army members")
	}
	reject(joinFreeOrder(2, "reserve"), "Army not found")
	reject(joinFreeOrder(0, "reserve"), "Invalid army")
	cmd := joinFreeOrder(1, "reserve")
	cmd.Line = []int{1}
	reject(cmd, "Invalid army order")
	cmd.Line, cmd.General = nil, 1
	reject(cmd, "Invalid army order")
	cmd.General = 0
	if err := s.Tactic("blue", "reserve", "withdraw", 17); err != nil {
		t.Fatal(err)
	}
	reject(cmd, "Unit withdrawing")
	s.Units[2].Disruption = 100
	s.startRegroup()
	s.routeBrokenUnits()
	reject(cmd, "Unit routed")
	s.Cells[16] = Cell{Terrain: "town", Objective: true, Owner: "blue"}
	s.routeBrokenUnits()
	reject(cmd, "Unit regrouping")
	s.Armies[0].Members = nil
	reject(cmd, "Army not found")
}
