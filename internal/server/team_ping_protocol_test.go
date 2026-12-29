package server_test

import (
	"encoding/json"
	"reflect"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

func readTeamPing(t *testing.T, p playerConn, at int) {
	t.Helper()
	if err := p.SetReadDeadline(time.Now().Add(4 * time.Second)); err != nil {
		t.Fatal(err)
	}
	kind, data, err := p.ReadMessage()
	if err != nil {
		t.Fatal(err)
	}
	var got map[string]any
	if kind != websocket.TextMessage || json.Unmarshal(data, &got) != nil || !reflect.DeepEqual(got, map[string]any{"type": "ping", "at": float64(at)}) {
		t.Fatalf("Unexpected signal payload: %s", data)
	}
}

func TestTeamPingWire(t *testing.T) {
	game := startGame(t, t.TempDir())
	h, a, e := game.connect(t), game.connect(t), game.connect(t)
	w, _ := h.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": customScenario()})
	_, red := e.enter(request{"type": "join", "name": "丙", "side": "red", "code": w.Code})
	h.next()
	h.send(request{"type": "ping", "at": 0})
	h.receipt(0, "teammate required")
	_, blue := a.enter(request{"type": "join", "name": "乙", "side": "blue", "code": w.Code})
	h.next()
	e.next()
	last := len(blue.State.Cells) - 1
	if blue.State.Visible[last] {
		t.Fatal("Expected an unseen cell")
	}
	h.send(request{"type": "ping", "at": last})
	readTeamPing(t, h, last)
	readTeamPing(t, a, last)
	h.send(request{"type": "ping", "at": 0})
	h.receipt(0, "too many requests")
	a.send(request{"type": "ping", "at": 0})
	readTeamPing(t, h, 0)
	readTeamPing(t, a, 0)
	// 只读下一条正常快照，若夹带任何敌方信号或额外回执就会失败。
	current := h.accepted(request{"type": "speed", "speed": 0}, a)
	if !reflect.DeepEqual(current, blue.State) || !reflect.DeepEqual(e.next().State, red.State) {
		t.Fatal("Signal changed state or reached opponent")
	}
}

func TestTeamPingInvalid(t *testing.T) {
	game := startGame(t, t.TempDir())
	h, a := game.connect(t), game.connect(t)
	w, _ := h.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": customScenario()})
	a.enter(request{"type": "join", "name": "乙", "side": "blue", "code": w.Code})
	h.next()
	for _, v := range []any{nil, -1, 48, 1.5, "1", false, []int{1}, request{}} {
		h.send(request{"type": "ping", "at": v})
		h.receipt(0, "invalid request")
	}
	for _, raw := range []string{
		"{\"type\":\"ping\"}",
		"{\"type\":\"ping\",\"at\":0,\"at\":1}",
		"{\"type\":\"ping\",\"at\":0,\"side\":\"red\"}",
		"{\"type\":\"ping\",\"at\":0,\"requestId\":42}",
		"{\"type\":\"ping\",\"at\":0,\"text\":\"x\"}",
		"{\"type\":\"ping\",\"at\":0,\"type\":\"ping\"}",
		"{\"type\":\"ping\",\"at\":0.0}",
		"{\"type\":\"ping\",\"at\":999999999999999999999}",
	} {
		if err := h.WriteMessage(websocket.TextMessage, []byte(raw)); err != nil {
			t.Fatal(err)
		}
		h.receipt(0, "invalid request")
	}
	h.send(request{"type": "ping", "at": 0})
	readTeamPing(t, h, 0)
	readTeamPing(t, a, 0)
}

func TestTeamPingRejoin(t *testing.T) {
	game := startGame(t, t.TempDir())
	h, a := game.connect(t), game.connect(t)
	w, _ := h.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": customScenario()})
	ally, _ := a.enter(request{"type": "join", "name": "乙", "side": "blue", "code": w.Code})
	h.next()
	a.send(request{"type": "ping", "at": 7})
	readTeamPing(t, h, 7)
	readTeamPing(t, a, 7)
	if err := a.Close(); err != nil {
		t.Fatal(err)
	}
	if got := h.next(); got.Type != "state" || got.Players[1].Online {
		t.Fatal("Expected disconnected ally")
	}
	h.send(request{"type": "ping", "at": 9})
	h.receipt(0, "teammate required")
	replacement := game.connect(t)
	replacement.enter(request{"type": "resume", "code": w.Code, "token": ally.Token})
	h.next()
	replacement.send(request{"type": "ping", "at": 8})
	replacement.receipt(0, "too many requests")
	h.send(request{"type": "ping", "at": 10})
	readTeamPing(t, h, 10)
	readTeamPing(t, replacement, 10)
}
