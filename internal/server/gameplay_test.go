package server_test

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"wargame/internal/engine"
)

func customScenario() engine.Scenario {
	scenario := engine.Scenario{Name: "河谷", Width: 8, Height: 6, Cells: make([]engine.Cell, 48)}
	for i := range scenario.Cells {
		scenario.Cells[i].Terrain = "plain"
	}
	scenario.Cells[27].Objective = true
	scenario.Units = []engine.Unit{
		{ID: "b", Name: "蓝军", Kind: "infantry", Side: "blue", At: 0, HP: 100, Morale: 100, Supply: 100},
		{ID: "r", Name: "红军", Kind: "infantry", Side: "red", At: 7, HP: 100, Morale: 100, Supply: 100},
	}
	return scenario
}

func TestSoloScenarioAndRunningRestart(t *testing.T) {
	for _, side := range []string{"blue", "red"} {
		t.Run(side, func(t *testing.T) {
			dir := t.TempDir()
			game := startGame(t, dir)
			host := game.connect(t)
			scenario := customScenario()
			w, initial := host.enter(request{"type": "create", "name": "甲", "side": side, "solo": true, "scenario": scenario})
			if !initial.Solo || !reflect.DeepEqual(initial.State.Cells, scenario.Cells) || len(initial.State.Units) != 1 || initial.State.Units[0].Side != side {
				t.Fatal("unexpected solo view")
			}
			guest := game.connect(t)
			guest.send(request{"type": "join", "code": w.Code, "name": "乙", "side": side})
			guest.expectError("solo room")
			host.send(request{"type": "speed", "speed": 2})
			active := host.until(func(m reply) bool { return m.Type == "state" && m.State.Minute > 0 })
			if active.State.Minute != 2 {
				t.Fatal("incorrect clock step")
			}
			if len(active.State.Units) != 1 || active.State.Units[0].Side != side {
				t.Fatal("hidden AI unit in player view")
			}
			game.stop()
			// 从停服后的完整存档检查对侧推演，玩家快照不能提供敌方路线。
			data, err := os.ReadFile(filepath.Join(dir, w.Code+".json"))
			if err != nil {
				t.Fatal(err)
			}
			var saved struct{ State engine.State }
			if err := json.Unmarshal(data, &saved); err != nil {
				t.Fatal(err)
			}
			if len(saved.State.Units) != 2 || saved.State.Intel == nil || strings.Contains(string(data), w.Token) {
				t.Fatal("invalid private save")
			}
			aiSide := "red"
			if side == "red" {
				aiSide = "blue"
			}
			expected := engine.New(scenario)
			for range saved.State.Minute {
				expected.Step(aiSide)
			}
			if !reflect.DeepEqual(expected.Units, saved.State.Units) {
				t.Fatal("solo simulation diverged")
			}
			game = startGame(t, dir)
			_, resumed := game.connect(t).enter(request{"type": "resume", "code": w.Code, "token": w.Token})
			if resumed.Speed != 0 || resumed.State.Minute < 2 || !resumed.Solo || resumed.State.Name != scenario.Name || len(resumed.State.Units) != 1 || resumed.State.Units[0].Side != side {
				t.Fatal("unexpected running restart")
			}
		})
	}
}

func TestOrdersAndValidation(t *testing.T) {
	game := startGame(t, t.TempDir())
	host := game.connect(t)
	scenario := customScenario()
	for _, tc := range []struct {
		input request
		msg   string
	}{
		{request{"type": "speed", "speed": 2}, "invalid request"},
		{request{"type": "create", "name": "  ", "side": "red"}, "invalid name"},
		{request{"type": "create", "name": strings.Repeat("兵", 21), "side": "blue"}, "invalid name"},
		{request{"type": "create", "name": "甲", "side": "green"}, "invalid side"},
		{request{"type": "create", "name": "甲", "side": "blue", "scenario": nil}, "invalid scenario"},
	} {
		host.send(tc.input)
		host.expectError(tc.msg)
	}
	invalid := scenario
	invalid.Cells = invalid.Cells[:47]
	host.send(request{"type": "create", "name": "甲", "side": "blue", "scenario": invalid})
	host.expectError(engine.Validate(invalid).Error())
	w, _ := host.enter(request{"type": "create", "name": strings.Repeat("兵", 20), "side": "blue", "scenario": scenario})
	ally := game.connect(t)
	ally.enter(request{"type": "join", "code": w.Code, "name": "乙", "side": "blue"})
	other := game.connect(t)
	_, red := other.enter(request{"type": "join", "code": w.Code, "name": "丙", "side": "red"})
	if len(red.State.Units) != 1 || red.State.Units[0].Side != "red" || red.State.Visible[0] || !red.State.Visible[7] {
		t.Fatal("wrong red view on join")
	}
	other.send(request{"type": "order", "unitId": "b", "target": 1, "side": "blue"})
	refused := engine.New(scenario).Order("red", "b", 1)
	if refused == nil {
		t.Fatal("cross-side order accepted")
	}
	other.expectError(refused.Error())
	other.send(request{"type": "order", "unitId": "unknown", "target": 1})
	other.expectError(refused.Error())
	ally.send(request{"type": "order", "unitId": "b"})
	ally.expectError("invalid request")
	ally.send(request{"type": "order", "unitId": "b", "target": 1})
	var seen *engine.State
	for _, p := range []playerConn{host, ally} {
		got := p.until(func(m reply) bool { return m.Type == "state" && len(m.State.Units[0].Path) > 0 })
		if got.State.Minute != 0 || got.Speed != 0 || len(got.State.Units) != 1 || got.State.Units[0].Path[0] != 1 || (seen != nil && !reflect.DeepEqual(seen, got.State)) {
			t.Fatal("order not synchronized")
		}
		seen = got.State
	}
	if hidden := other.next(); hidden.Type != "state" || !reflect.DeepEqual(red.State, hidden.State) {
		t.Fatal("enemy order changed opposing view")
	}
	host.send(request{"type": "order", "unitId": "b", "target": -1})
	for _, p := range []playerConn{host, ally, other} {
		if stopped := p.next(); stopped.Type != "state" || len(stopped.State.Units[0].Path) != 0 {
			t.Fatal("stop failed")
		}
	}
	other.send(request{"type": "order", "unitId": "r", "target": 0})
	if got := other.next(); got.Type != "state" || len(got.State.Units) != 1 || len(got.State.Units[0].Path) == 0 {
		t.Fatal("cell zero was rejected")
	}
}

func TestConcurrentCapacityAndOfflineSeats(t *testing.T) {
	game := startGame(t, t.TempDir())
	host := game.connect(t)
	w, _ := host.enter(request{"type": "create", "name": "甲", "side": "blue"})
	join := request{"type": "join", "code": w.Code, "name": "乙", "side": "red"}
	var candidates []playerConn
	for range 10 {
		candidates = append(candidates, game.connect(t))
	}
	sent := make(chan error, len(candidates))
	for _, guest := range candidates {
		go func() { sent <- guest.WriteJSON(join) }()
	}
	for range candidates {
		if err := <-sent; err != nil {
			t.Fatal(err)
		}
	}
	var joined []playerConn
	for _, guest := range candidates {
		response := guest.next()
		switch response.Type {
		case "welcome":
			joined = append(joined, guest)
		case "error":
			if response.Message != "room is full" {
				t.Fatalf("unexpected refusal: %s", response.Message)
			}
		default:
			t.Fatalf("unexpected first packet: %s", response.Type)
		}
	}
	if len(joined) != 7 {
		t.Fatalf("unexpected number of admissions: %d", len(joined))
	}
	full := host.until(func(m reply) bool { return m.Type == "state" && len(m.Players) == 8 })
	for _, p := range full.Players {
		if !p.Online {
			t.Fatal("expected online players")
		}
	}
	for _, guest := range joined {
		_ = guest.Close()
	}
	host.until(func(m reply) bool {
		if m.Type != "state" || len(m.Players) != 8 {
			return false
		}
		for _, p := range m.Players {
			if p.ID != w.ID && p.Online {
				return false
			}
		}
		return true
	})
	extra := game.connect(t)
	extra.send(join)
	extra.expectError("room is full")
}

func TestConnectionLimitAndShutdown(t *testing.T) {
	game := startGame(t, t.TempDir())
	for range 64 {
		game.connect(t)
	}
	endpoint := "ws" + strings.TrimPrefix(game.URL, "http") + "/ws"
	for range 2 {
		conn, response, err := websocket.DefaultDialer.Dial(endpoint, nil)
		if err == nil {
			conn.Close()
			t.Fatal("unexpected connection")
		}
		if response == nil || response.StatusCode != http.StatusServiceUnavailable {
			t.Fatalf("unexpected upgrade error: %v", err)
		}
		response.Body.Close()
		game.backend.Close()
	}
}

func TestFrameLimits(t *testing.T) {
	game := startGame(t, t.TempDir())
	p := game.connect(t)
	if err := p.WriteMessage(websocket.BinaryMessage, []byte("hello")); err != nil {
		t.Fatal(err)
	}
	p.expectError("invalid request")
	p.enter(request{"type": "create", "name": "甲", "side": "red"})
	if err := p.WriteMessage(websocket.TextMessage, []byte("{")); err != nil {
		t.Fatal(err)
	}
	p.expectError("invalid request")
	p.send(request{"type": strings.Repeat("a", 4097)})
	_ = p.SetReadDeadline(time.Now().Add(3 * time.Second))
	if _, _, err := p.ReadMessage(); !websocket.IsCloseError(err, websocket.CloseMessageTooBig) {
		t.Fatalf("unexpected oversized frame response: %v", err)
	}
}
