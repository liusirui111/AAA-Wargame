package server_test

import (
	"reflect"
	"slices"
	"testing"
)

func TestReturnUnitSideAndReceipts(t *testing.T) {
	game := startGame(t, t.TempDir())
	host, ally, enemy := game.connect(t), game.connect(t), game.connect(t)
	w, _ := host.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": armyScenario()})
	ally.enter(request{"type": "join", "name": "乙", "code": w.Code, "side": "blue"})
	host.next()
	enemy.enter(request{"type": "join", "name": "丙", "code": w.Code, "side": "red"})
	host.next()
	ally.next()
	host.accepted(request{"type": "army", "armyId": 1, "action": "defend", "unitIds": []string{"b", "b2"}, "line": []int{17, 18}, "requestId": 1}, ally)
	host.accepted(request{"type": "order", "unitId": "b", "target": 1, "requestId": 2}, ally)
	ally.accepted(request{"type": "order", "unitId": "b2", "target": 9, "requestId": 3}, host)
	enemy.accepted(request{"type": "army", "armyId": 1, "action": "attack", "unitIds": []string{"r"}, "line": []int{14}, "requestId": 1})
	red := enemy.accepted(request{"type": "order", "unitId": "r", "target": 6, "requestId": 2})
	order := func(n int, ids ...string) request {
		return request{"type": "army", "armyId": 1, "action": "return-unit", "unitIds": ids, "requestId": n}
	}
	spoof := order(4, "b")
	spoof["side"] = "blue"
	enemy.send(spoof)
	enemy.receipt(4, "Invalid army members")
	host.send(order(5, "b", "b2"))
	host.receipt(5, "Invalid army members")
	for i, field := range []string{"unitId", "target", "general", "speed"} {
		req := order(6+i, "b")
		req[field] = 0
		if field == "unitId" {
			req[field] = "b2"
		}
		ally.send(req)
		ally.receipt(6+i, "Invalid army order")
	}
	// 队友可让房主手动指挥的部队归队，自己接管的另一支不受影响。
	state := ally.accepted(order(10, "b"), host)
	a := armyAt(t, state, "blue", 1)
	if _, ok := a.Targets["b"]; !ok || len(a.Targets) != 1 || !slices.Equal(a.Manual, []string{"b2"}) {
		t.Fatalf("Unexpected individual deployment: %+v", a)
	}
	host.send(order(11, "b"))
	host.receipt(11, "Invalid army members")
	host.accepted(request{"type": "speed", "speed": 1}, ally)
	if got := enemy.next(); got.Speed != 1 || !reflect.DeepEqual(got.State, red) {
		t.Fatal("Return order affected the opposing side")
	}
}
