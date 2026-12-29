package server_test

import (
	"reflect"
	"slices"
	"testing"

	"github.com/gorilla/websocket"
)

func editFrontRequest(id int, base, line []int) request {
	return request{"type": "army", "armyId": 1, "action": "edit-front", "baseLine": base, "line": line, "requestId": id}
}

func TestEditFrontConcurrentAndRestore(t *testing.T) {
	dir := t.TempDir()
	game := startGame(t, dir)
	host, ally, enemy := game.connect(t), game.connect(t), game.connect(t)
	w, _ := host.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": armyScenario()})
	ally.enter(request{"type": "join", "name": "乙", "side": "blue", "code": w.Code})
	host.next()
	_, red := enemy.enter(request{"type": "join", "name": "丙", "side": "red", "code": w.Code})
	host.next()
	ally.next()
	base := []int{1, 2}
	host.accepted(request{"type": "army", "action": "defend", "armyId": 1, "unitIds": []string{"b", "b2"}, "line": base}, ally)
	host.accepted(request{"type": "army", "action": "queue-attack", "armyId": 1, "line": []int{24, 25}}, ally)
	host.accepted(request{"type": "army", "action": "pause", "armyId": 1}, ally)
	ally.accepted(request{"type": "order", "unitId": "b2", "target": 9, "requestId": 3}, host)
	enemy.send(editFrontRequest(4, base, []int{1}))
	enemy.receipt(4, "Army not found")

	// 同时从同一原线向两侧延长，只能有一个胜者，失败一方不得收到第二份状态。
	seats := []playerConn{host, ally}
	lines := [][]int{{0, 1, 2}, {1, 2, 3}}
	start := make(chan struct{})
	sent := make(chan error, 2)
	for i, seat := range seats {
		go func() {
			<-start
			sent <- seat.WriteJSON(editFrontRequest(5, base, lines[i]))
		}()
	}
	close(start)
	for range seats {
		if err := <-sent; err != nil {
			t.Fatal(err)
		}
	}
	first, second := host.next(), ally.next()
	if first.Type != "state" || !reflect.DeepEqual(first, second) {
		t.Fatal("Concurrent front edits diverged")
	}
	a := armyAt(t, first.State, "blue", 1)
	winner := slices.IndexFunc(lines, func(line []int) bool { return slices.Equal(a.Front, line) })
	if winner < 0 || !a.Paused || len(a.Targets) != 0 || len(a.Queue) != 1 || !slices.Equal(a.Manual, []string{"b2"}) {
		t.Fatalf("Unexpected paused front: %+v", a)
	}
	seats[winner].receipt(5, "")
	seats[1-winner].receipt(5, "Front changed")
	host.accepted(request{"type": "speed", "speed": 1}, ally)
	if got := enemy.next(); got.Speed != 1 || !reflect.DeepEqual(got.State, red.State) {
		t.Fatal("Private front changes reached the opposing side")
	}
	game.stop()
	game = startGame(t, dir)
	back := game.connect(t)
	_, restored := back.enter(request{"type": "resume", "code": w.Code, "token": w.Token})
	if restored.Speed != 0 || !reflect.DeepEqual(a, armyAt(t, restored.State, "blue", 1)) {
		t.Fatal("Front or queue changed across restart")
	}
	back.send(editFrontRequest(6, base, []int{2}))
	back.receipt(6, "Front changed")
	updated := back.accepted(editFrontRequest(7, a.Front, base))
	if !slices.Equal(armyAt(t, updated, "blue", 1).Front, base) {
		t.Fatal("Could not shorten restored front")
	}
}

func TestEditFrontStrictParameters(t *testing.T) {
	game := startGame(t, t.TempDir())
	host := game.connect(t)
	host.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": armyScenario()})
	base := []int{0, 1}
	before := host.accepted(request{"type": "army", "action": "defend", "armyId": 1, "unitIds": []string{"b"}, "line": base})
	for i, tc := range []struct {
		key    string
		value  any
		reason string
	}{
		{"line", nil, "Invalid line"},
		{"baseLine", nil, "Invalid line"},
		{"line", []any{nil}, "Invalid line"},
		{"baseLine", []any{nil, 1}, "Invalid line"},
		{"line", []float64{0.5}, "invalid request"},
		{"baseLine", []string{"0", "1"}, "invalid request"},
		{"unitIds", []string{}, "Invalid army order"},
		{"general", 0, "Invalid army order"},
		{"target", nil, "Invalid army order"},
		{"side", "red", "Invalid army order"},
		{"extra", true, "Invalid army order"},
		{"action", "defend", "Invalid army order"},
	} {
		req := editFrontRequest(i+1, base, []int{0})
		req[tc.key] = tc.value
		host.send(req)
		host.receipt(i+1, tc.reason)
	}
	raw := `{"type":"army","action":"edit-front","armyId":1,"baseLine":[0,1],"line":null,"line":[0],"requestId":15}`
	if err := host.WriteMessage(websocket.TextMessage, []byte(raw)); err != nil {
		t.Fatal(err)
	}
	host.receipt(15, "Invalid army order")
	if got := host.accepted(request{"type": "speed", "speed": 0}); !reflect.DeepEqual(before, got) {
		t.Fatal("Rejected front edits mutated the room")
	}
	host.accepted(editFrontRequest(16, base, []int{0}))
}
