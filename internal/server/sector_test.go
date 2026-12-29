package server_test

import (
	"reflect"
	"slices"
	"testing"
)

func TestArmySectorSharedOrdersAndRestart(t *testing.T) {
	dir := t.TempDir()
	game := startGame(t, dir)
	host, ally, enemy := game.connect(t), game.connect(t), game.connect(t)
	w, _ := host.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": armyScenario()})
	a, _ := ally.enter(request{"type": "join", "name": "乙", "side": "blue", "code": w.Code})
	host.next()
	_, red := enemy.enter(request{"type": "join", "name": "丙", "side": "red", "code": w.Code})
	host.next()
	ally.next()

	host.accepted(request{"type": "army", "action": "attack", "armyId": 8, "unitIds": []string{"b", "b2"}, "line": []int{3, 4}, "requestId": 1}, ally)
	host.accepted(request{"type": "army", "action": "queue-defend", "armyId": 8, "line": []int{10, 11}, "requestId": 2}, ally)
	host.accepted(request{"type": "army", "action": "defend", "armyId": 5, "unitIds": []string{"b3"}, "line": []int{18}, "requestId": 3}, ally)
	host.accepted(request{"type": "order", "unitId": "b2", "target": 9, "requestId": 4}, ally)
	host.accepted(request{"type": "army", "action": "sector-3", "armyId": 8, "requestId": 5}, ally)
	ally.accepted(request{"type": "army", "action": "sector-3", "armyId": 5}, host)
	paused := ally.accepted(request{"type": "army", "action": "sector-pause", "armyId": 3, "requestId": 6}, host)
	for _, id := range []int{8, 5} {
		if army := armyAt(t, paused, "blue", id); army.Sector != 3 || !army.Paused || len(army.Targets) != 0 {
			t.Fatalf("missing sector pause for army %d", id)
		}
	}
	// 敌方伪造阵营也不能获知对方是否存在同号战区计划，拒绝时没有额外推送。
	enemy.send(request{"type": "army", "action": "sector-resume", "armyId": 3, "side": "blue", "requestId": 6})
	enemy.receipt(6, "No active plan")
	if check := host.accepted(request{"type": "speed", "speed": 0}, ally); !reflect.DeepEqual(check, paused) || !reflect.DeepEqual(enemy.next().State, red.State) {
		t.Fatal("sector order crossed faction boundaries")
	}
	game.stop()
	restarted := startGame(t, dir)
	back := restarted.connect(t)
	_, saved := back.enter(request{"type": "resume", "code": a.Code, "token": a.Token})
	if !reflect.DeepEqual(saved.State, paused) || saved.Speed != 0 {
		t.Fatal("sector pause changed across restart")
	}
	active := back.accepted(request{"type": "army", "action": "sector-resume", "armyId": 3, "requestId": 7})
	for _, id := range []int{8, 5} {
		if army := armyAt(t, active, "blue", id); army.Sector != 3 || army.Paused || len(army.Targets) != 1 {
			t.Fatalf("missing sector resume for army %d", id)
		}
	}
	army := armyAt(t, active, "blue", 8)
	if !slices.Equal(army.Manual, []string{"b2"}) || len(army.Queue) != 1 || !slices.Equal(army.Queue[0].Line, []int{10, 11}) {
		t.Fatal("sector resume lost manual control or queued line")
	}
}
