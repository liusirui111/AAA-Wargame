package server_test

import (
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

// 确认只含退出结果和原始编号，下一帧应为正常关闭。
func assertLeft(t *testing.T, p playerConn, id int) {
	t.Helper()
	_ = p.SetReadDeadline(time.Now().Add(4 * time.Second))
	var got request
	if err := p.ReadJSON(&got); err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 || got["type"] != "left" || got["requestId"] != float64(id) {
		t.Fatal("Expected a matching leave receipt")
	}
	assertLeaveClosed(t, p)
}
func assertLeaveClosed(t *testing.T, p playerConn) {
	t.Helper()
	_ = p.SetReadDeadline(time.Now().Add(4 * time.Second))
	_, _, err := p.ReadMessage()
	if !websocket.IsCloseError(err, websocket.CloseNormalClosure) {
		t.Fatal("Expected normal closure without another frame")
	}
}

func TestLeaveReceipt(t *testing.T) {
	game := startGame(t, t.TempDir())
	create := request{"type": "create", "name": "甲", "side": "blue", "solo": true, "scenario": customScenario()}
	t.Run("rejection-retry-and-removal", func(t *testing.T) {
		p := game.connect(t)
		w, _ := p.enter(create)
		p.send(request{"type": "leave", "requestId": 76, "settlement": request{}})
		p.receipt(76, "settlement locked")
		p.send(request{"type": "leave", "requestId": 77})
		assertLeft(t, p, 77)
		other := game.connect(t)
		other.send(request{"type": "resume", "code": w.Code, "token": w.Token})
		other.expectError("room not found")
	})
	t.Run("legacy-and-zero", func(t *testing.T) {
		for _, cmd := range []request{{"type": "leave"}, {"type": "leave", "requestId": 0}} {
			p := game.connect(t)
			p.enter(create)
			p.send(cmd)
			assertLeaveClosed(t, p)
		}
	})
	t.Run("ordered-after-backlog", func(t *testing.T) {
		p := game.connect(t)
		p.enter(create)
		for n := 1; n <= 10; n++ {
			p.send(request{"type": "order", "requestId": n})
		}
		p.send(request{"type": "leave", "requestId": -39})
		for n := 1; n <= 10; n++ {
			p.receipt(n, "invalid request")
		}
		assertLeft(t, p, -39)
	})
	t.Run("multiplayer-private", func(t *testing.T) {
		host, guest := game.connect(t), game.connect(t)
		w, _ := host.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": customScenario()})
		next, _ := guest.enter(request{"type": "join", "name": "乙", "side": "red", "code": w.Code})
		host.next()
		host.send(request{"type": "leave", "requestId": 27})
		assertLeft(t, host, 27)
		if v := guest.next(); v.Type != "state" || len(v.Players) != 1 || v.HostID != next.ID {
			t.Fatal("Unexpected receipt or host transfer")
		}
		guest.send(request{"type": "leave", "requestId": 27})
		assertLeft(t, guest, 27)
	})
	t.Run("after-game-over", func(t *testing.T) {
		p := game.connect(t)
		p.enter(request{"type": "create", "name": "甲", "side": "blue", "solo": true, "scenario": weightedScenario()})
		p.send(ballot(1, "vote"))
		if p.votes().State.Winner == "" {
			t.Fatal("Missing final state")
		}
		p.receipt(1, "")
		p.send(request{"type": "leave", "requestId": 2})
		assertLeft(t, p, 2)
	})
}
