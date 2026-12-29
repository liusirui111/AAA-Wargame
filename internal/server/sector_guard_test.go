package server_test

import (
	"reflect"
	"slices"
	"testing"

	"github.com/gorilla/websocket"
	"wargame/internal/engine"
)

func sectorAction(id int, action string, expected ...int) request {
	cmd := request{"type": "army", "action": action, "armyId": 1, "requestId": id}
	if expected != nil {
		cmd["expectedArmyIds"] = expected
	}
	return cmd
}

func sectorFixture(t *testing.T, paused bool) (playerConn, playerConn, *engine.State) {
	t.Helper()
	game := startGame(t, t.TempDir())
	host, ally := game.connect(t), game.connect(t)
	w, _ := host.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": armyScenario()})
	ally.enter(request{"type": "join", "name": "乙", "side": "blue", "code": w.Code})
	host.next()
	host.accepted(request{"type": "army", "action": "attack", "armyId": 8, "unitIds": []string{"b", "b2"}, "line": []int{2, 3}}, ally)
	host.accepted(request{"type": "army", "action": "queue-defend", "armyId": 8, "line": []int{10, 11}}, ally)
	host.accepted(request{"type": "army", "action": "defend", "armyId": 5, "unitIds": []string{"b3"}, "line": []int{18}}, ally)
	if paused {
		for _, id := range []int{8, 5} {
			host.accepted(request{"type": "army", "action": "pause", "armyId": id}, ally)
		}
	}
	host.accepted(request{"type": "order", "unitId": "b2", "target": 9, "requestId": 2}, ally)
	host.accepted(request{"type": "army", "action": "sector-1", "armyId": 8}, ally)
	s := host.accepted(request{"type": "army", "action": "sector-2", "armyId": 5}, ally)
	return host, ally, s
}

func verifySectorUnchanged(t *testing.T, host, ally playerConn, before *engine.State) {
	t.Helper()
	if got := host.accepted(request{"type": "speed", "speed": 0}, ally); !reflect.DeepEqual(before, got) {
		t.Fatal("Stale request changed state, manual orders or queued stages")
	}
}

func TestSectorSelectionSwapped(t *testing.T) {
	for _, action := range []string{"sector-pause", "sector-resume"} {
		t.Run(action, func(t *testing.T) {
			resume := action == "sector-resume"
			host, ally, initial := sectorFixture(t, resume)
			a := armyAt(t, initial, "blue", 8)
			if a.Sector != 1 || a.Paused != resume {
				t.Fatal("Invalid confirmation fixture")
			}
			// 先保存甲确认时所见军号。乙调出八军、调入五军，战区计划数量不变。
			stale := sectorAction(12, action, 8)
			ally.accepted(request{"type": "army", "action": "sector-2", "armyId": 8}, host)
			changed := ally.accepted(request{"type": "army", "action": "sector-1", "armyId": 5}, host)
			host.send(stale)
			host.receipt(12, "Sector changed")
			verifySectorUnchanged(t, host, ally, changed)
			got := host.accepted(sectorAction(13, action, 5), ally)
			original := armyAt(t, got, "blue", 8)
			if armyAt(t, got, "blue", 5).Paused == resume || !reflect.DeepEqual(original, armyAt(t, changed, "blue", 8)) ||
				!slices.Equal(original.Manual, []string{"b2"}) || len(original.Queue) != 1 {
				t.Fatal("Unexpected army changed on valid order")
			}
			t.Log("Guard rejected swapped IDs without side effects; reconfirming army 5 succeeded")
		})
	}
}

func TestSectorSelectionLegacy(t *testing.T) {
	host, ally, _ := sectorFixture(t, false)
	ally.accepted(request{"type": "army", "action": "sector-1", "armyId": 5}, host)
	got := host.accepted(sectorAction(1, "sector-pause"), ally)
	for _, id := range []int{8, 5} {
		if !armyAt(t, got, "blue", id).Paused {
			t.Fatal("Legacy pause omitted plan")
		}
	}
	noID := sectorAction(0, "sector-resume")
	delete(noID, "requestId")
	got = host.accepted(noID, ally)
	for _, id := range []int{8, 5} {
		if armyAt(t, got, "blue", id).Paused {
			t.Fatal("Legacy resume omitted plan")
		}
	}
}

func TestSectorSelectionExactScope(t *testing.T) {
	host, ally, _ := sectorFixture(t, false)
	expanded := ally.accepted(request{"type": "army", "action": "sector-1", "armyId": 5}, host)
	host.send(sectorAction(10, "sector-pause", 8))
	host.receipt(10, "Sector changed")
	verifySectorUnchanged(t, host, ally, expanded)
	// 同一集合不同顺序应成功。
	host.accepted(sectorAction(11, "sector-pause", 5, 8), ally)
	mixed := ally.accepted(request{"type": "army", "action": "resume", "armyId": 8}, host)
	host.send(sectorAction(12, "sector-resume", 8, 5))
	host.receipt(12, "Sector changed")
	verifySectorUnchanged(t, host, ally, mixed)
	host.accepted(sectorAction(13, "sector-resume", 5), ally)
	reduced := ally.accepted(request{"type": "army", "action": "clear", "armyId": 5}, host)
	host.send(sectorAction(14, "sector-pause", 5, 8))
	host.receipt(14, "Sector changed")
	verifySectorUnchanged(t, host, ally, reduced)
	host.accepted(sectorAction(15, "sector-pause", 8), ally)
	empty := ally.accepted(request{"type": "army", "action": "sector-2", "armyId": 8}, host)
	host.send(sectorAction(16, "sector-resume", 8))
	host.receipt(16, "Sector changed")
	verifySectorUnchanged(t, host, ally, empty)
	host.send(sectorAction(17, "sector-resume"))
	host.receipt(17, "No active plan")
}

func TestSectorSelectionInvalid(t *testing.T) {
	host, ally, before := sectorFixture(t, false)
	for i, bad := range []any{nil, []int{}, []int{8, 8}, []int{0}, []int{9}, []any{nil}, []any{1.25}, []string{"8"}, 8, []int{1, 2, 3, 4, 5, 6, 7, 8, 1}} {
		req := sectorAction(10+i, "sector-pause")
		req["expectedArmyIds"] = bad
		host.send(req)
		host.receipt(10+i, "Invalid army order")
	}
	raw := `{"type":"army","action":"sector-pause","armyId":1,"expectedArmyIds":[5],"expectedArmyIds":[8],"requestId":21}`
	if err := host.WriteMessage(websocket.TextMessage, []byte(raw)); err != nil {
		t.Fatal(err)
	}
	host.receipt(21, "Invalid army order")
	req := sectorAction(22, "sector-pause", 8)
	req["side"] = "blue"
	host.send(req)
	host.receipt(22, "Invalid army order")
	host.send(sectorAction(23, "sector-2", 8))
	host.receipt(23, "Invalid army order")
	verifySectorUnchanged(t, host, ally, before)
}

func TestSectorSelectionFactionIsolation(t *testing.T) {
	game := startGame(t, t.TempDir())
	host, red := game.connect(t), game.connect(t)
	w, _ := host.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": armyScenario()})
	_, first := red.enter(request{"type": "join", "name": "乙", "side": "red", "code": w.Code})
	host.next()
	red.send(sectorAction(1, "sector-pause", 8))
	red.receipt(1, "Sector changed")
	host.accepted(request{"type": "army", "action": "defend", "armyId": 8, "unitIds": []string{"b"}, "line": []int{1}})
	host.accepted(request{"type": "army", "action": "sector-1", "armyId": 8})
	red.send(sectorAction(2, "sector-pause", 8))
	red.receipt(2, "Sector changed")
	host.accepted(sectorAction(3, "sector-pause", 8))
	host.accepted(request{"type": "speed", "speed": 0})
	if got := red.next(); !reflect.DeepEqual(first.State, got.State) {
		t.Fatal("Sector validation exposed another faction")
	}
}

// 两个席位同时确认同一份名单，只能有一个成功，另一个必须收到变更提示。
func TestSectorSelectionConcurrent(t *testing.T) {
	host, ally, _ := sectorFixture(t, false)
	for i, action := range []string{"sector-pause", "sector-resume"} {
		id := 20 + i
		start := make(chan struct{})
		sent := make(chan error, 2)
		for _, seat := range []playerConn{host, ally} {
			go func() {
				<-start
				sent <- seat.WriteJSON(sectorAction(id, action, 8))
			}()
		}
		close(start)
		for range 2 {
			if err := <-sent; err != nil {
				t.Fatal(err)
			}
		}
		a, b := host.next(), ally.next()
		if a.Type != "state" || !reflect.DeepEqual(a, b) || armyAt(t, a.State, "blue", 8).Paused != (i == 0) {
			t.Fatal("Concurrent sector updates diverged")
		}
		x, y := host.next(), ally.next()
		if x.Type == "error" {
			x, y = y, x
		}
		if x.Type != "ack" || x.RequestID != id || y.Type != "error" || y.RequestID != id || y.Message != "Sector changed" {
			t.Fatal("Expected exactly one successful sector order")
		}
		verifySectorUnchanged(t, host, ally, a.State)
	}
}
