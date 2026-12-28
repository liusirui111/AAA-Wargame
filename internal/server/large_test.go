package server_test

import (
	"context"
	"fmt"
	"net"
	"net/http"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"wargame/internal/engine"
)

// 计量底层连接实际读出的字节，包含帧头，排除握手和此前的消息。
type countedConn struct {
	net.Conn
	read int
}

func (c *countedConn) Read(p []byte) (int, error) {
	n, err := c.Conn.Read(p)
	c.read += n
	return n, err
}

func (game localGame) measured(t *testing.T, compressed bool) (playerConn, *countedConn) {
	t.Helper()
	counter := &countedConn{}
	dialer := websocket.Dialer{EnableCompression: compressed, HandshakeTimeout: 5 * time.Second}
	dialer.NetDialContext = func(ctx context.Context, network, addr string) (net.Conn, error) {
		var d net.Dialer
		conn, err := d.DialContext(ctx, network, addr)
		if err != nil {
			return nil, err
		}
		counter.Conn = conn
		return counter, nil
	}
	conn, resp, err := dialer.Dial("ws"+strings.TrimPrefix(game.URL, "http")+"/ws", http.Header{"Origin": {game.URL}})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = conn.Close() })
	if strings.Contains(resp.Header.Get("Sec-WebSocket-Extensions"), "permessage-deflate") != compressed {
		t.Fatal("incorrect compression negotiation")
	}
	return playerConn{conn, t}, counter
}

func TestLargeMixedCompression(t *testing.T) {
	dir := t.TempDir()
	game := startGame(t, dir)
	const w, h = 84, 54
	m := engine.Scenario{Name: "平原演习", Width: w, Height: h, Cells: make([]engine.Cell, w*h)}
	for i := range m.Cells {
		m.Cells[i] = engine.Cell{Terrain: "plain", Road: i%7 == 0}
		if i%9 == 0 {
			m.Cells[i].Terrain = "forest"
		}
	}
	m.Cells[len(m.Cells)/2].Objective = true
	for _, side := range []string{"blue", "red"} {
		for j := range 32 {
			at := j
			if side == "red" {
				at = len(m.Cells) - 1 - j
			}
			id := fmt.Sprintf("%s%d", side, j)
			m.Units = append(m.Units, engine.Unit{ID: id, Name: id, Side: side, Kind: "infantry", At: at, HP: 100, Morale: 100, Supply: 100})
		}
	}
	host, compressed := game.measured(t, true)
	ally, plain := game.measured(t, false)
	red, _ := game.measured(t, true)
	welcome, _ := host.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": m})
	ally.enter(request{"type": "join", "name": "乙", "side": "blue", "code": welcome.Code})
	host.next()
	red.enter(request{"type": "join", "name": "丙", "side": "red", "code": welcome.Code})
	host.next()
	ally.next()
	compressed.read, plain.read = 0, 0
	start := time.Now()
	host.send(request{"type": "speed", "speed": 0})
	a, b, c := host.next(), ally.next(), red.next()
	elapsed := time.Since(start)
	if a.Type != "state" || b.Type != "state" || c.Type != "state" || len(a.State.Cells) != w*h || len(a.State.Units) != 32 || len(c.State.Units) != 32 ||
		!reflect.DeepEqual(a, b) || a.State.Units[0].Side != "blue" || c.State.Units[0].Side != "red" || reflect.DeepEqual(a.State.Visible, c.State.Visible) {
		t.Fatal("incorrect large map projection")
	}
	t.Logf("84x54 mixed clients: plain=%d bytes, deflate=%d bytes, reduction=%.1f%%, three local clients=%s", plain.read, compressed.read, 100*(1-float64(compressed.read)/float64(plain.read)), elapsed)
	if compressed.read <= 0 || compressed.read >= plain.read/2 {
		t.Fatal("expected compressed map frame")
	}
	for id := 1; id <= 4; id++ {
		host.send(request{"type": "order", "unitId": "blue0", "target": w * id, "requestId": id})
		got, peer := host.next(), ally.next()
		if got.Type != "state" || !reflect.DeepEqual(got, peer) {
			t.Fatal("teammate command diverged")
		}
		host.receipt(id, "")
	}
	host.send(request{"type": "speed", "speed": 8})
	if update := red.next(); update.Type != "state" || update.Speed != 8 {
		t.Fatal("unchanged enemy received command snapshots")
	}
	game.stop()
	game = startGame(t, dir)
	back, _ := game.measured(t, true)
	_, restored := back.enter(request{"type": "resume", "code": welcome.Code, "token": welcome.Token})
	if restored.Speed != 0 || len(restored.State.Cells) != w*h || len(restored.State.Units) != 32 || len(restored.State.Units[0].Path) == 0 {
		t.Fatal("large map restart lost orders")
	}
}

func TestMaximumMapUpload(t *testing.T) {
	game := startGame(t, t.TempDir())
	scenario := customScenario()
	scenario.Width, scenario.Height = 96, 64
	scenario.Cells = make([]engine.Cell, scenario.Width*scenario.Height)
	for i := range scenario.Cells {
		scenario.Cells[i] = engine.Cell{Terrain: "town", Objective: true, Road: true, Name: strings.Repeat("&", 20), Owner: "blue"}
	}
	last := len(scenario.Cells) - 1
	scenario.Units[1].At = last
	scenario.Cells[last].Owner = "red"
	host, _ := game.measured(t, true)
	_, snapshot := host.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": scenario})
	if !reflect.DeepEqual(snapshot.State.Cells, scenario.Cells) || len(snapshot.State.Visible) != len(scenario.Cells) {
		t.Fatal("maximum map truncated in transit")
	}
}

func TestCompressedReadLimit(t *testing.T) {
	game := startGame(t, t.TempDir())
	p, _ := game.measured(t, true)
	p.enter(request{"type": "create", "side": "red", "name": "甲", "scenario": customScenario()})
	p.send(request{"type": "order", "unitId": strings.Repeat("a", 8192), "target": 1})
	_ = p.SetReadDeadline(time.Now().Add(3 * time.Second))
	if _, _, err := p.ReadMessage(); !websocket.IsCloseError(err, websocket.CloseMessageTooBig) {
		t.Fatalf("unexpected expanded frame response: %v", err)
	}
}

func TestDefaultMapWireSize(t *testing.T) {
	game := startGame(t, t.TempDir())
	host, compressed := game.measured(t, true)
	ally, plain := game.measured(t, false)
	w, _ := host.enter(request{"type": "create", "name": "甲", "side": "blue"})
	ally.enter(request{"type": "join", "name": "乙", "side": "blue", "code": w.Code})
	host.next()
	compressed.read, plain.read = 0, 0
	start := time.Now()
	host.send(request{"type": "speed", "speed": 0})
	a, b := host.next(), ally.next()
	elapsed := time.Since(start)
	if a.Type != "state" || !reflect.DeepEqual(a, b) || compressed.read >= plain.read {
		t.Fatal("default map compression mismatch")
	}
	t.Logf("default %dx%d: plain=%d bytes, deflate=%d bytes, two local clients=%s", a.State.Width, a.State.Height, plain.read, compressed.read, elapsed)
}

func TestCompressedPrivateOrders(t *testing.T) {
	game := startGame(t, t.TempDir())
	m := customScenario()
	m.Cells[0] = engine.Cell{Terrain: "town", Objective: true, Owner: "blue"}
	m.Units[1].At = 2
	blue, _ := game.measured(t, true)
	red, _ := game.measured(t, true)
	w, _ := blue.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": m})
	_, initial := red.enter(request{"type": "join", "name": "乙", "side": "red", "code": w.Code})
	blue.next()
	blue.send(request{"type": "tactic", "action": "appoint", "unitId": "b", "target": 1, "requestId": 1})
	if got := blue.next(); got.Type != "state" || got.State.Units[0].General != 1 {
		t.Fatal("general assignment missing")
	}
	blue.receipt(1, "")
	blue.send(request{"type": "tactic", "action": "recruit", "unitId": "town", "target": 0, "requestId": 2})
	if got := blue.next(); got.Type != "state" || len(got.State.Musters) != 1 {
		t.Fatal("recruitment missing")
	}
	blue.receipt(2, "")
	blue.send(request{"type": "speed", "speed": 0})
	if got := red.next(); got.Type != "state" || !reflect.DeepEqual(initial.State, got.State) {
		t.Fatal("opponent received private recruitment or general information")
	}
}
