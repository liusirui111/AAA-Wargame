package server_test

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"wargame/internal/engine"
)

func refill(id int, unit string, amount int) request {
	return request{"type": "tactic", "action": "reinforce", "requestId": id, "unitId": unit, "target": amount}
}

// 正式剧本必须满编。先正常建房，再在停服的测试存档内准备战损和指定余额。
func damagedRoom(t *testing.T, m engine.Scenario, funds map[string]int) (string, reply) {
	t.Helper()
	dir := t.TempDir()
	game := startGame(t, dir)
	ticket, first := game.connect(t).enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": m})
	if !reflect.DeepEqual(first.State.Funds, map[string]int{"blue": 100}) {
		t.Fatal("unexpected opening balance")
	}
	game.stop()
	path := filepath.Join(dir, ticket.Code+".json")
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var save map[string]json.RawMessage
	var state engine.State
	if err := json.Unmarshal(raw, &save); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(save["state"], &state); err != nil {
		t.Fatal(err)
	}
	state.Units[0].HP = 40
	state.Funds = funds
	save["state"], err = json.Marshal(state)
	if err != nil {
		t.Fatal(err)
	}
	raw, err = json.Marshal(save)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, raw, 0600); err != nil {
		t.Fatal(err)
	}
	return dir, ticket
}

func checkBlue(t *testing.T, s *engine.State, hp, balance int) {
	t.Helper()
	if s == nil || len(s.Units) == 0 || s.Units[0].ID != "b" || s.Units[0].HP != hp ||
		!reflect.DeepEqual(s.Funds, map[string]int{"blue": balance}) {
		t.Fatalf("expected blue HP %d, private balance %d", hp, balance)
	}
}

func TestReinforceReplayPrivacyRestart(t *testing.T) {
	dir, ticket := damagedRoom(t, weightedScenario(), nil)
	game := startGame(t, dir)
	host, ally, red := game.connect(t), game.connect(t), game.connect(t)
	resume := request{"type": "resume", "code": ticket.Code, "token": ticket.Token, "side": "red"}
	_, opening := host.enter(resume)
	if opening.Rules != 6 {
		t.Fatal("weighted rules changed")
	}
	checkBlue(t, opening.State, 40, 100)
	ally.enter(request{"type": "join", "name": "乙", "side": "blue", "code": ticket.Code})
	host.next()
	_, enemy := red.enter(request{"type": "join", "name": "丙", "side": "red", "code": ticket.Code})
	host.next()
	ally.next()
	if !reflect.DeepEqual(enemy.State.Funds, map[string]int{"red": 100}) || enemy.State.Visible[0] {
		t.Fatal("enemy received private money or unexpected vision")
	}

	checkBlue(t, host.accepted(refill(42, "b", 10), ally), 50, 90)
	checkBlue(t, ally.accepted(refill(42, "b", 10), host), 60, 80)
	checkBlue(t, host.accepted(refill(43, "b", 3), ally), 63, 77)
	// 非相邻重发只重放回执，不再广播。改换数量或部队不能挪用已结算的编号。
	host.send(refill(42, "b", 10))
	host.receipt(42, "")
	host.send(refill(42, "b", 1))
	host.receipt(42, "invalid request")
	host.send(refill(42, "r", 10))
	host.receipt(42, "invalid request")
	forged := refill(42, "b", 1)
	forged["side"] = "blue"
	red.send(forged)
	red.receipt(42, "Not your unit")
	red.send(refill(43, "missing", 1))
	red.receipt(43, "Not your unit")

	checkBlue(t, host.accepted(request{"type": "speed", "speed": 0}, ally), 63, 77)
	if now := red.next(); !reflect.DeepEqual(now.State, enemy.State) {
		t.Fatal("reinforcement leaked to opponent")
	}
	data, err := os.ReadFile(filepath.Join(dir, ticket.Code+".json"))
	if err != nil {
		t.Fatal(err)
	}
	var stored struct{ State engine.State }
	if err := json.Unmarshal(data, &stored); err != nil || stored.State.Units[0].HP != 63 ||
		!reflect.DeepEqual(stored.State.Funds, map[string]int{"blue": 77, "red": 100}) {
		t.Fatal("receipt arrived before durable charge")
	}
	other := game.connect(t)
	_, restored := other.enter(resume)
	checkBlue(t, restored.State, 63, 77)
	host.expectError("session replaced")
	ally.next()
	red.next()
	checkBlue(t, other.accepted(refill(42, "b", 4), ally), 67, 73)
	game.stop()
	restarted := startGame(t, dir)
	back := restarted.connect(t)
	_, final := back.enter(resume)
	checkBlue(t, final.State, 67, 73)
	if final.Speed != 0 || final.Rules != 6 {
		t.Fatal("bad restored clock or rules")
	}
}

func TestReinforceConcurrentBudget(t *testing.T) {
	m := customScenario()
	m.Cells[0] = engine.Cell{Objective: true, Terrain: "town", Owner: "blue"}
	dir, ticket := damagedRoom(t, m, map[string]int{"blue": 12, "red": 0})
	game := startGame(t, dir)
	players := []playerConn{game.connect(t), game.connect(t)}
	_, initial := players[0].enter(request{"type": "resume", "code": ticket.Code, "token": ticket.Token})
	if initial.Rules != 5 {
		t.Fatal("legacy rules changed")
	}
	players[1].enter(request{"type": "join", "code": ticket.Code, "side": "blue", "name": "乙"})
	players[0].next()
	start, sent := make(chan struct{}), make(chan error, 2)
	for _, p := range players {
		go func() {
			<-start
			sent <- p.WriteJSON(refill(7, "b", 12))
		}()
	}
	close(start)
	for range players {
		if err := <-sent; err != nil {
			t.Fatal(err)
		}
	}
	success, denied := 0, 0
	for _, p := range players {
		checkBlue(t, p.next().State, 52, 0)
		msg := p.next()
		if msg.RequestID != 7 {
			t.Fatal("missing receipt ID")
		}
		switch {
		case msg.Type == "ack":
			success++
		case msg.Type == "error" && msg.Message == "Insufficient funds":
			denied++
		default:
			t.Fatalf("unexpected result: %s %q", msg.Type, msg.Message)
		}
		p.send(refill(7, "b", 12))
		p.receipt(7, msg.Message)
	}
	if success != 1 || denied != 1 {
		t.Fatal("concurrent spending did not serialize")
	}
	game.stop()
	restarted := startGame(t, dir)
	_, after := restarted.connect(t).enter(request{"type": "resume", "code": ticket.Code, "token": ticket.Token})
	checkBlue(t, after.State, 52, 0)
}

func TestReinforceRejections(t *testing.T) {
	dir, ticket := damagedRoom(t, weightedScenario(), map[string]int{"blue": 20, "red": 9})
	game := startGame(t, dir)
	p := game.connect(t)
	_, first := p.enter(request{"type": "resume", "code": ticket.Code, "token": ticket.Token})
	for _, tc := range []struct {
		req request
		err string
	}{
		{refill(0, "b", 1), "invalid request"},
		{refill(-1, "b", 1), "invalid request"},
		{request{"type": "tactic", "action": "reinforce", "unitId": "b", "target": 1}, "invalid request"},
		{request{"type": "tactic", "action": "reinforce", "unitId": "b", "requestId": 1}, "invalid request"},
		{request{"type": "tactic", "action": "reinforce", "unitId": "b", "target": 2.5, "requestId": 2}, "invalid request"},
		{refill(3, "", 1), "invalid request"},
		{refill(4, "b", -1), "Invalid reinforcement"},
		{refill(5, "b", 0), "Invalid reinforcement"},
		{refill(6, "b", 61), "Invalid reinforcement"},
		{refill(7, "b", 21), "Insufficient funds"},
		{refill(8, strings.Repeat("x", 49), 1), "Not your unit"},
	} {
		id, _ := tc.req["requestId"].(int)
		p.send(tc.req)
		p.receipt(id, tc.err)
	}
	if current := p.accepted(request{"type": "speed", "speed": 0}); !reflect.DeepEqual(current, first.State) {
		t.Fatal("rejected reinforcement mutated the room")
	}
	p.accepted(request{"type": "order", "unitId": "b", "target": 1, "requestId": 9})
	p.send(refill(10, "b", 5))
	p.receipt(10, "Reinforcement unavailable")
	p.accepted(request{"type": "order", "unitId": "b", "target": -1, "requestId": 11})
	p.send(refill(10, "b", 5))
	p.receipt(10, "Reinforcement unavailable")
	checkBlue(t, p.accepted(refill(12, "b", 5)), 45, 15)
	red := game.connect(t)
	red.enter(request{"type": "join", "code": ticket.Code, "side": "red", "name": "乙"})
	p.next()
	p.accepted(ballot(13, "vote"))
	end := red.next()
	if !reflect.DeepEqual(end.State.Funds, map[string]int{"red": 9}) || end.State.Winner != "red" {
		t.Fatal("terminal balance exposed")
	}
	for _, e := range end.State.Events {
		if strings.Contains(e.Text, "军费") {
			t.Fatal("private spending report exposed")
		}
	}
	p.send(refill(14, "b", 5))
	p.receipt(14, "Game over")
	p.send(refill(12, "b", 5))
	p.receipt(12, "")
}
