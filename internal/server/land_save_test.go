package server_test

import (
	"reflect"
	"slices"
	"testing"
)

// 重启前后按玩家视角比较。进度由权威状态重新计算，不能把上次发给客户端的视图当成存档。
func TestLandSaveRestart(t *testing.T) {
	dir := t.TempDir()
	game := startGame(t, dir)
	host := game.connect(t)
	m := armyScenario()
	m.Cells[0].Terrain = "hill"
	m.Units[0].Kind = "artillery"
	m.Units[1].At, m.Units[4].At = 1, 2
	ticket, _ := host.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": m})
	host.accepted(request{"type": "army", "action": "defend", "armyId": 1, "unitIds": []string{"b"}, "line": []int{0}, "requestId": 1})
	host.accepted(request{"type": "army", "action": "queue-attack", "armyId": 1, "line": []int{9, 10}, "requestId": 2})
	host.accepted(request{"type": "army", "action": "queue-defend", "armyId": 1, "line": []int{18}, "requestId": 3})
	host.accepted(request{"type": "army", "action": "doctrine-assault", "armyId": 1, "requestId": 4})
	host.accepted(request{"type": "army", "action": "focus-fire", "armyId": 1, "line": []int{2}, "requestId": 5})
	host.accepted(request{"type": "order", "unitId": "b3", "target": 24, "requestId": 6})
	before := host.accepted(request{"type": "tactic", "unitId": "b3", "action": "waypoint", "target": 25, "requestId": 7})
	game.stop()
	restarted := startGame(t, dir)
	back := restarted.connect(t)
	_, snapshot := back.enter(request{"type": "resume", "token": ticket.Token, "code": ticket.Code})
	if !reflect.DeepEqual(before, snapshot.State) {
		t.Fatal("The side snapshot changed across restart")
	}
	army := armyAt(t, snapshot.State, "blue", 1)
	if army.FireAt == nil || *army.FireAt != 2 || army.Doctrine != "assault" || len(army.Queue) != 2 ||
		army.Progress == nil || army.Progress.Reason != "unavailable" {
		t.Fatalf("Army priority, doctrine or queue lost: %+v", army)
	}
	for _, u := range snapshot.State.Units {
		if u.ID == "b3" && slices.Equal(u.Waypoints, []int{25}) && slices.Equal(u.Path, []int{24}) {
			return
		}
	}
	t.Fatal("Missing manual march after resume")
}
