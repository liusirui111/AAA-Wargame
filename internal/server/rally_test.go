package server_test

import (
	"reflect"
	"slices"
	"testing"

	"github.com/gorilla/websocket"
	"wargame/internal/engine"
)

func rallyScenario() engine.Scenario {
	m := customScenario()
	m.Units[0].At = 16
	m.Cells[8] = engine.Cell{Terrain: "town", Objective: true, Owner: "blue"}
	m.Cells[6].Terrain = "river"
	return m
}

func rallyRequest(id int) request {
	return request{"type": "tactic", "unitId": "town", "action": "set-rally", "target": 8, "trainingUntil": 45, "rallyAt": 0, "requestId": id}
}

func TestRallyPrivateRestartAndDeployment(t *testing.T) {
	dir := t.TempDir()
	game := startGame(t, dir)
	blue, ally, red := game.connect(t), game.connect(t), game.connect(t)
	w, _ := blue.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": rallyScenario()})
	ally.enter(request{"type": "join", "name": "乙", "side": "blue", "code": w.Code})
	blue.next()
	rw, initial := red.enter(request{"type": "join", "name": "丙", "side": "red", "code": w.Code})
	blue.next()
	ally.next()
	blue.accepted(townOrder(1, 8, "recruit"), ally)
	ally.accepted(rallyRequest(2), blue)
	// 清除命令即使省略编号，也不能向敌方广播变更。
	clear := request{"type": "tactic", "action": "clear-rally", "unitId": "town", "target": 8, "trainingUntil": 45}
	if got := blue.accepted(clear, ally); got.Musters[0].RallyAt != nil {
		t.Fatal("Rally was not cleared")
	}
	before := ally.accepted(rallyRequest(3), blue)
	if at := before.Musters[0].RallyAt; at == nil || *at != 0 || before.Events[len(before.Events)-1].Category != "recruit" {
		t.Fatal("Missing private rally update")
	}
	red.send(rallyRequest(3))
	red.receipt(3, "Not your town")
	blue.accepted(request{"type": "speed", "speed": 0}, ally)
	if got := red.next(); !reflect.DeepEqual(initial.State, got.State) {
		t.Fatal("Rally command disclosed private state")
	}
	game.stop()
	game = startGame(t, dir)
	blue, red = game.connect(t), game.connect(t)
	_, restored := blue.enter(request{"type": "resume", "code": w.Code, "token": w.Token})
	_, opposite := red.enter(request{"type": "resume", "code": rw.Code, "token": rw.Token})
	blue.next()
	if restored.Speed != 0 || !reflect.DeepEqual(before, restored.State) || !reflect.DeepEqual(initial.State, opposite.State) {
		t.Fatal("Rally or privacy changed on restore")
	}
	blue.accepted(request{"type": "speed", "speed": 15})
	red.next()
	for minute := 15; minute <= 45; minute += 15 {
		own, other := blue.next(), red.next()
		if own.State.Minute != minute || other.State.Minute != minute || len(other.State.Musters) != 0 {
			t.Fatalf("Unexpected training tick at %d", minute)
		}
		for _, e := range other.State.Events {
			if e.Category == "recruit" {
				t.Fatal("Opposing rally event leaked")
			}
		}
		if minute < 45 {
			if len(own.State.Units) != 1 || own.State.Musters[0].RallyAt == nil {
				t.Fatal("Rally applied before deployment")
			}
			continue
		}
		if len(own.State.Units) != 2 || own.State.Units[1].At != 8 || !slices.Equal(own.State.Units[1].Path, []int{0}) ||
			own.State.Musters[0].RallyAt != nil || own.State.Musters[0].Until != 0 || own.State.Musters[0].ReadyAt != 180 {
			t.Fatal("Invalid rally path or cooldown after restart")
		}
	}
	blue.send(request{"type": "speed", "speed": 0})
	blue.until(func(msg reply) bool { return msg.Type == "state" && msg.Speed == 0 })
	blue.send(rallyRequest(4))
	blue.receipt(4, "Training changed")
}

func TestRallyProtocolRejections(t *testing.T) {
	game := startGame(t, t.TempDir())
	p := game.connect(t)
	p.enter(request{"type": "create", "name": "甲", "side": "blue", "solo": true, "scenario": rallyScenario()})
	p.send(rallyRequest(1))
	p.receipt(1, "Training changed")
	before := p.accepted(townOrder(2, 8, "recruit"))
	for i, tc := range []struct {
		field  string
		value  any
		reason string
	}{
		{"unitId", "b", "invalid request"},
		{"target", nil, "invalid request"},
		{"target", -1, "Invalid target"},
		{"trainingUntil", nil, "invalid request"},
		{"trainingUntil", 0, "invalid request"},
		{"trainingUntil", 1.5, "invalid request"},
		{"trainingUntil", 44, "Training changed"},
		{"rallyAt", nil, "invalid request"},
		{"rallyAt", "0", "invalid request"},
		{"rallyAt", 6, "Invalid rally point"},
		{"rallyAt", 48, "Invalid rally point"},
		{"rallyAt", -1, "Invalid rally point"},
		{"action", "clear-rally", "invalid request"},
		{"side", "blue", "invalid request"},
	} {
		req := rallyRequest(i + 3)
		req[tc.field] = tc.value
		p.send(req)
		p.receipt(i+3, tc.reason)
	}
	req := rallyRequest(17)
	req["action"], req["rallyAt"] = "clear-rally", nil
	p.send(req)
	p.receipt(17, "invalid request")
	req = rallyRequest(18)
	delete(req, "rallyAt")
	p.send(req)
	p.receipt(18, "invalid request")
	raw := `{"type":"tactic","unitId":"town","action":"set-rally","target":8,"trainingUntil":45,"rallyAt":1,"rallyAt":0,"requestId":19}`
	if err := p.WriteMessage(websocket.TextMessage, []byte(raw)); err != nil {
		t.Fatal(err)
	}
	p.receipt(19, "invalid request")
	if got := p.accepted(request{"type": "speed", "speed": 0}); !reflect.DeepEqual(before, got) {
		t.Fatal("Rejected rally command changed the game")
	}
}
