package server_test

import (
	"reflect"
	"slices"
	"testing"
)

func joinFreeRequest(id, army int, units ...string) request {
	return request{"type": "army", "action": "join-free", "armyId": army, "unitIds": units, "requestId": id}
}

func TestJoinFreeConcurrentAndRestore(t *testing.T) {
	dir := t.TempDir()
	game := startGame(t, dir)
	host, ally, enemy := game.connect(t), game.connect(t), game.connect(t)
	w, _ := host.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": armyScenario()})
	ally.enter(request{"type": "join", "name": "乙", "side": "blue", "code": w.Code})
	host.next()
	_, red := enemy.enter(request{"type": "join", "name": "丙", "side": "red", "code": w.Code})
	host.next()
	ally.next()
	host.accepted(request{"type": "army", "action": "defend", "armyId": 1, "unitIds": []string{"b"}, "line": []int{2, 3}}, ally)
	ally.accepted(request{"type": "army", "action": "attack", "armyId": 2, "unitIds": []string{"b2"}, "line": []int{10, 11}}, host)
	before := host.accepted(request{"type": "order", "unitId": "b3", "target": 17, "requestId": 1}, ally)
	enemy.send(joinFreeRequest(2, 1, "b3"))
	enemy.receipt(2, "Army not found")

	// 两位队友分别向不同集团军接收同一支增援，后到的军令不得转隶它。
	seats := []playerConn{host, ally}
	start, sent := make(chan struct{}), make(chan error, 2)
	for i, seat := range seats {
		go func() {
			<-start
			sent <- seat.WriteJSON(joinFreeRequest(3, i+1, "b3"))
		}()
	}
	close(start)
	for range seats {
		if err := <-sent; err != nil {
			t.Fatal(err)
		}
	}
	first, second := host.next(), ally.next()
	if first.Type != "state" || !reflect.DeepEqual(first, second) || !reflect.DeepEqual(first.State.Units, before.Units) {
		t.Fatal("Concurrent assignment diverged or changed a route")
	}
	winner := -1
	for i := range seats {
		got, want := armyAt(t, first.State, "blue", i+1), armyAt(t, before, "blue", i+1)
		if slices.Contains(got.Members, "b3") {
			if winner >= 0 {
				t.Fatal("Both armies claimed the same reinforcement")
			}
			winner = i
			want.Members = append(want.Members, "b3")
			want.Manual = []string{"b3"}
		}
		if !reflect.DeepEqual(got, want) {
			t.Fatal("Join changed existing army tasks")
		}
	}
	if winner < 0 {
		t.Fatal("Reinforcement remained unassigned")
	}
	seats[winner].receipt(3, "")
	seats[1-winner].receipt(3, "Invalid army members")
	for i, seat := range seats {
		seat.send(joinFreeRequest(4, i+1, "b3"))
		seat.receipt(4, "Invalid army members")
	}
	host.accepted(request{"type": "speed", "speed": 0}, ally)
	if got := enemy.next(); !reflect.DeepEqual(got.State, red.State) {
		t.Fatal("Assignment leaked to opposing side")
	}
	game.stop()
	game = startGame(t, dir)
	back := game.connect(t)
	_, saved := back.enter(request{"type": "resume", "code": w.Code, "token": w.Token})
	if !reflect.DeepEqual(saved.State, first.State) {
		t.Fatal("Assignment changed across restart")
	}
	back.send(joinFreeRequest(5, 2-winner, "b3"))
	back.receipt(5, "Invalid army members")
	resumed := back.accepted(request{"type": "army", "armyId": winner + 1, "action": "return-unit", "unitIds": []string{"b3"}, "requestId": 6})
	if a := armyAt(t, resumed, "blue", winner+1); len(a.Manual) != 0 || len(a.Targets) != 2 {
		t.Fatal("Reinforcement could not return after restart")
	}
}

func TestJoinFreeProtocolRejections(t *testing.T) {
	game := startGame(t, t.TempDir())
	p := game.connect(t)
	p.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": armyScenario()})
	before := p.accepted(request{"type": "army", "action": "form", "armyId": 1, "unitIds": []string{"b"}})
	for i, ids := range [][]string{nil, {}, {"r"}, {"missing"}, {"b2", "b3"}, {"b2", "b2"}} {
		p.send(joinFreeRequest(i+1, 1, ids...))
		p.receipt(i+1, "Invalid army members")
	}
	for i, key := range []string{"side", "general", "unitId", "line", "target", "speed"} {
		req := joinFreeRequest(i+7, 1, "b2")
		req[key] = nil
		p.send(req)
		p.receipt(i+7, "Invalid army order")
	}
	if got := p.accepted(request{"type": "speed", "speed": 0}); !reflect.DeepEqual(got, before) {
		t.Fatal("Rejected assignment changed room state")
	}
}
