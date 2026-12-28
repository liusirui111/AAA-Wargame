package server_test

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"wargame/internal/engine"
	"wargame/internal/server"
)

// 仅通过对外协议观察，避免用房间内部结构代替客户端校验。
type reply struct {
	Type, Code, ID, HostID, Token, Message string
	RequestID                              int
	Rules                                  int
	SurrenderVotes                         []string
	Solo                                   bool
	Speed                                  int
	State                                  *engine.State
	Players                                []struct {
		ID, Name, Side, Token string
		Online                bool
	}
}

type request map[string]any

type localGame struct {
	*httptest.Server
	backend *server.Server
}

func startGame(t *testing.T, dir string) localGame {
	t.Helper()
	backend, err := server.New(dir)
	if err != nil {
		t.Fatal(err)
	}
	game := localGame{httptest.NewServer(backend.Handler()), backend}
	t.Cleanup(game.stop)
	return game
}

func (game localGame) stop() {
	game.backend.Close()
	game.Server.Close()
}

type playerConn struct {
	*websocket.Conn
	test *testing.T
}

func (game localGame) connect(t *testing.T) playerConn {
	t.Helper()
	conn, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(game.URL, "http")+"/ws", http.Header{"Origin": {game.URL}})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = conn.Close() })
	return playerConn{conn, t}
}

func (p playerConn) send(v request) {
	p.test.Helper()
	if err := p.WriteJSON(v); err != nil {
		p.test.Fatal(err)
	}
}

func (p playerConn) next() reply {
	p.test.Helper()
	if err := p.SetReadDeadline(time.Now().Add(4 * time.Second)); err != nil {
		p.test.Fatal(err)
	}
	var msg reply
	_, raw, err := p.ReadMessage()
	if err != nil {
		p.test.Fatal(err)
	}
	if err := json.Unmarshal(raw, &msg); err != nil {
		p.test.Fatal(err)
	}
	if msg.Type != "ack" && msg.Type != "error" && bytes.Contains(raw, []byte(`"requestId":`)) {
		p.test.Fatal("unexpected request identifier")
	}
	if msg.Type == "state" {
		for _, key := range []string{"intel", "digest", "token", "audience"} {
			if bytes.Contains(raw, []byte(`"`+key+`":`)) {
				p.test.Fatalf("unexpected private key: %s", key)
			}
		}
		if msg.State == nil || msg.HostID == "" || msg.Token != "" || msg.State.Intel != nil {
			p.test.Fatal("incomplete or private state")
		}
		if msg.State.Winner == "" && len(msg.State.Visible) != len(msg.State.Cells) {
			p.test.Fatal("missing visibility mask")
		}
		for _, event := range msg.State.Events {
			if event.Audience != "" {
				p.test.Fatal("exposed event audience")
			}
		}
		for _, player := range msg.Players {
			if player.Token != "" {
				p.test.Fatal("private token in player list")
			}
		}
	}
	return msg
}

func (p playerConn) until(matches func(reply) bool) reply {
	p.test.Helper()
	for range 32 {
		msg := p.next()
		if matches(msg) {
			return msg
		}
		if msg.Type != "state" {
			p.test.Fatalf("unexpected %s %q", msg.Type, msg.Message)
		}
	}
	p.test.Fatal("expected message missing")
	return reply{}
}

func (p playerConn) expectError(message string) {
	p.test.Helper()
	p.until(func(m reply) bool { return m.Type == "error" && m.Message == message })
}

func (p playerConn) untilClose() {
	p.test.Helper()
	_ = p.SetReadDeadline(time.Now().Add(3 * time.Second))
	for {
		_, _, err := p.ReadMessage()
		if err != nil {
			if !websocket.IsCloseError(err, websocket.CloseNormalClosure) {
				p.test.Fatalf("unexpected leave result: %v", err)
			}
			return
		}
	}
}

func (p playerConn) enter(v request) (reply, reply) {
	p.test.Helper()
	p.send(v)
	w := p.next()
	if w.Type != "welcome" || !regexp.MustCompile(`^[A-HJ-NP-Z2-9]{6}$`).MatchString(w.Code) || w.ID == "" || w.Token == "" || w.ID == w.Token {
		p.test.Fatalf("expected welcome, got %q %q", w.Type, w.Message)
	}
	state := p.next()
	if state.Type != "state" || state.Code != w.Code {
		p.test.Fatalf("expected initial state, got %q", state.Type)
	}
	return w, state
}

func TestHTTPContract(t *testing.T) {
	game := startGame(t, t.TempDir())
	for _, path := range []string{"/api/scenario", "/api/health"} {
		response, err := game.Client().Get(game.URL + path)
		if err != nil {
			t.Fatal(err)
		}
		if response.StatusCode != http.StatusOK || !strings.HasPrefix(response.Header.Get("Content-Type"), "application/json") {
			t.Fatalf("unexpected response for %s", path)
		}
		decoder := json.NewDecoder(response.Body)
		if path == "/api/scenario" {
			var scenario engine.Scenario
			if err := decoder.Decode(&scenario); err != nil {
				t.Fatal(err)
			}
			if err := engine.Validate(scenario); err != nil {
				t.Fatal(err)
			}
		} else {
			var health struct{ OK bool }
			if err := decoder.Decode(&health); err != nil || !health.OK {
				t.Fatal("unhealthy")
			}
		}
		response.Body.Close()
	}
	conn, response, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(game.URL, "http")+"/ws", http.Header{"Origin": {"https://other.example"}})
	if err == nil {
		conn.Close()
		t.Fatal("unexpected cross-origin upgrade")
	}
	if response == nil || response.StatusCode != http.StatusForbidden {
		t.Fatalf("unexpected origin check: %v", err)
	}
	response.Body.Close()
}

func TestSpeedInputAndTerminalTick(t *testing.T) {
	game := startGame(t, t.TempDir())
	host, guest := game.connect(t), game.connect(t)
	w, _ := host.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": customScenario(),
		"settlement": request{"timeLimit": 35}})
	guest.enter(request{"type": "join", "name": "乙", "side": "red", "code": w.Code})
	host.next()
	for _, speed := range []any{nil, -1, 33, 1000} {
		host.send(request{"type": "speed", "speed": speed})
		host.receipt(0, "invalid speed")
	}
	host.send(request{"type": "speed"})
	host.receipt(0, "invalid speed")
	for _, speed := range []any{1.5, "3", true, []int{2}} {
		host.send(request{"type": "speed", "speed": speed})
		host.receipt(0, "invalid request")
	}
	for _, speed := range []int{0, 3, 32} {
		guest.send(request{"type": "speed", "speed": speed})
		guest.receipt(0, "host only")
	}
	// 先同步速度，再逐批同步战场。第二批只剩三分钟，双方必须在同一分钟停表。
	host.send(request{"type": "speed", "speed": 32})
	for _, want := range []struct {
		speed, minute int
		winner        string
	}{{32, 0, ""}, {32, 32, ""}, {0, 35, "draw"}} {
		for _, player := range []playerConn{host, guest} {
			got := player.next()
			if got.Type != "state" || got.Speed != want.speed || got.State.Minute != want.minute || got.State.Winner != want.winner {
				t.Fatalf("unexpected clock at minute %d: %s speed=%d", want.minute, got.Type, got.Speed)
			}
		}
	}
	host.send(request{"type": "speed", "speed": 3})
	host.receipt(0, "game over")
}

func TestRoomLeadershipAndRestoration(t *testing.T) {
	dir := t.TempDir()
	game := startGame(t, dir)
	host := game.connect(t)
	w, state := host.enter(request{"type": "create", "name": "  团长  ", "side": "blue", "solo": false})
	if state.HostID != w.ID || state.Speed != 0 || state.Solo || len(state.Players) != 1 || state.Players[0].Name != "团长" || !state.Players[0].Online {
		t.Fatal("unexpected host state")
	}
	// 从当前剧本挑选可行的相邻目标，避免绑定旧地图的格号。
	model := engine.New(engine.DefaultScenario())
	var unitID string
	var target int
	for _, u := range model.Units {
		if u.Side != "blue" || u.At%model.Width == model.Width-1 {
			continue
		}
		if model.Order("blue", u.ID, u.At+1) == nil {
			unitID, target = u.ID, u.At+1
			break
		}
	}
	if unitID == "" {
		t.Fatal("no available adjacent destination")
	}
	host.send(request{"type": "order", "unitId": unitID, "target": target})
	planned := host.next()
	matched := false
	if planned.Type == "state" {
		for _, u := range planned.State.Units {
			if u.ID == unitID && len(u.Path) == 1 && u.Path[0] == target {
				matched = true
			}
		}
	}
	if !matched {
		t.Fatal("default scenario order failed")
	}
	guest := game.connect(t)
	g, state := guest.enter(request{"type": "join", "code": w.Code, "name": "副官", "side": "blue"})
	if len(state.Players) != 2 || g.ID == w.ID || g.Token == w.Token {
		t.Fatal("join failed")
	}
	guest.send(request{"type": "speed", "speed": 4})
	guest.expectError("host only")
	host.send(request{"type": "speed", "speed": 33})
	host.expectError("invalid speed")
	host.send(request{"type": "speed", "speed": 4})
	guest.until(func(m reply) bool { return m.Type == "state" && m.Speed == 4 && m.State.Minute >= 4 })
	host.Close()
	paused := guest.until(func(m reply) bool { return m.Type == "state" && m.Speed == 0 && !m.Players[0].Online })
	if paused.HostID != w.ID || paused.State.Minute%4 != 0 {
		t.Fatal("host disconnection did not preserve leadership and pause")
	}
	resume := request{"type": "resume", "code": w.Code, "token": w.Token}
	again := game.connect(t)
	recovered, state := again.enter(resume)
	if recovered.ID != w.ID || recovered.Token != w.Token || state.Speed != 0 || state.State.Minute != paused.State.Minute {
		t.Fatal("failed to resume paused game")
	}
	takeover := game.connect(t)
	takeover.enter(resume)
	again.expectError("session replaced")
	takeover.send(request{"type": "leave"})
	guest.until(func(m reply) bool {
		return m.Type == "state" && len(m.Players) == 1 && m.HostID == g.ID && m.Speed == 0
	})
	game.stop()

	game = startGame(t, dir)
	retired := game.connect(t)
	retired.send(resume)
	retired.expectError("invalid session")
	rejoined := game.connect(t)
	resumed, state := rejoined.enter(request{"type": "resume", "code": w.Code, "token": g.Token})
	if resumed.ID != g.ID || state.HostID != g.ID || state.State.Minute != paused.State.Minute || state.Speed != 0 {
		t.Fatal("room lost on restart")
	}
	rejoined.send(request{"type": "leave"})
	rejoined.untilClose()
	game.stop()
	game = startGame(t, dir)
	removed := game.connect(t)
	removed.send(request{"type": "resume", "code": w.Code, "token": g.Token})
	removed.expectError("room not found")
}

func TestProxyOrigin(t *testing.T) {
	game := startGame(t, t.TempDir())
	host := strings.TrimPrefix(game.URL, "http://")
	headers := http.Header{"Origin": {"https://" + host}, "X-Forwarded-Proto": {"https"}}
	conn, _, err := websocket.DefaultDialer.Dial("ws://"+host+"/ws", headers)
	if err != nil {
		t.Fatal(err)
	}
	conn.Close()
	headers.Set("Origin", game.URL)
	conn, response, err := websocket.DefaultDialer.Dial("ws://"+host+"/ws", headers)
	if err == nil {
		conn.Close()
		t.Fatal("accepted wrong scheme")
	}
	if response == nil || response.StatusCode != http.StatusForbidden {
		t.Fatalf("unexpected proxy response: %v", err)
	}
	response.Body.Close()
}

func TestTransferPrefersOnlinePlayer(t *testing.T) {
	game := startGame(t, t.TempDir())
	host := game.connect(t)
	w, _ := host.enter(request{"type": "create", "name": "甲", "side": "blue"})
	first := game.connect(t)
	inactive, _ := first.enter(request{"type": "join", "code": w.Code, "name": "乙", "side": "blue"})
	active := game.connect(t)
	next, _ := active.enter(request{"type": "join", "code": w.Code, "name": "丙", "side": "red"})
	first.Close()
	active.until(func(m reply) bool { return m.Type == "state" && len(m.Players) == 3 && !m.Players[1].Online })
	host.send(request{"type": "leave"})
	transfer := active.next()
	if transfer.Type != "state" || transfer.HostID != next.ID || transfer.Speed != 0 || len(transfer.Players) != 2 {
		t.Fatal("offline seat selected before online player")
	}
	active.send(request{"type": "speed", "speed": 1})
	active.until(func(m reply) bool { return m.Type == "state" && m.Speed == 1 && m.State.Minute > 0 })
	active.send(request{"type": "leave"})
	active.untilClose()
	_, back := game.connect(t).enter(request{"type": "resume", "code": w.Code, "token": inactive.Token})
	if back.HostID != inactive.ID || back.Speed != 0 || len(back.Players) != 1 {
		t.Fatal("remaining offline host was not preserved")
	}
}
