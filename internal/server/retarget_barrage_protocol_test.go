package server_test

import (
	"reflect"
	"testing"

	"github.com/gorilla/websocket"
)

func TestRetargetBarrageWire(t *testing.T) {
	m := customScenario()
	m.Units[0].Kind = "artillery"
	game := startGame(t, t.TempDir())
	h := game.connect(t)
	_, initial := h.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": m})
	command := func(id int) request {
		return request{"type": "tactic", "action": "retarget-barrage", "unitId": "b", "target": 3, "requestId": id}
	}
	for i, v := range []any{nil, 0, -1, "8", true, 8.5, []int{8}, request{}} {
		req := command(i + 1)
		req["expectedAutoUntil"] = v
		h.send(req)
		h.receipt(i+1, "invalid request")
	}
	h.send(command(9))
	h.receipt(9, "invalid request")
	for i, extra := range []request{{"type": "order"}, {"unitId": ""}, {"target": nil}, {"side": "blue"}, {"action": "barrage"}, {"expectedRoster": nil}} {
		req := command(10 + i)
		req["expectedAutoUntil"] = 8
		for key, v := range extra {
			req[key] = v
		}
		h.send(req)
		h.receipt(10+i, "invalid request")
	}
	raw := "{\"type\":\"tactic\",\"action\":\"retarget-barrage\",\"unitId\":\"b\",\"target\":3,\"expectedAutoUntil\":9,\"expectedAutoUntil\":8,\"requestId\":16}"
	if err := h.WriteMessage(websocket.TextMessage, []byte(raw)); err != nil {
		t.Fatal(err)
	}
	h.receipt(16, "invalid request")
	stale := command(17)
	stale["expectedAutoUntil"] = 8
	h.send(stale)
	h.receipt(17, "Barrage changed")
	if !reflect.DeepEqual(initial.State, h.accepted(request{"type": "speed", "speed": 0})) {
		t.Fatal("Rejected request changed game state")
	}
	legacy := command(18)
	legacy["action"] = "barrage"
	got := h.accepted(legacy)
	if got.Units[0].Supply != 75 || got.Units[0].AutoAim || got.Units[0].Until != 8 {
		t.Fatal("Normal barrage changed")
	}
	h.send(stale)
	h.receipt(17, "Barrage changed")
}
