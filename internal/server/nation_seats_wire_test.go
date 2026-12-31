package server_test

import (
	"testing"
	"time"
	"wargame/internal/engine"
)

func nationSeatMap() engine.Scenario {
	m := weightedScenario()
	m.Cells[0].Nation = "russia"
	m.Cells[7].Nation = "germany"
	m.Units[0].Nation = "russia"
	m.Units[1].Nation = "germany"
	u := m.Units[1]
	u.ID, u.At, u.Nation = "a", 39, "austria"
	m.Units = append(m.Units, u)
	return m
}

func checkNationFrame(t *testing.T, c playerConn, want ...string) {
	t.Helper()
	var msg struct {
		Type    string
		Speed   int
		Players []struct{ Nation, Side, Token, Digest string }
	}
	if err := c.SetReadDeadline(time.Now().Add(4 * time.Second)); err != nil {
		t.Fatal(err)
	}
	if err := c.ReadJSON(&msg); err != nil {
		t.Fatal(err)
	}
	if msg.Type != "state" || msg.Speed != 0 || len(msg.Players) != len(want) {
		t.Fatal("Unexpected nation frame")
	}
	for i, p := range msg.Players {
		if p.Nation != want[i] || p.Token != "" || p.Digest != "" || p.Nation == "russia" && p.Side != "blue" || p.Nation != "" && p.Nation != "russia" && p.Side != "red" {
			t.Fatalf("Wrong nation at seat %d", i)
		}
	}
}

func TestNationSeatsRestart(t *testing.T) {
	dir := t.TempDir()
	game := startGame(t, dir)
	h, a, b := game.connect(t), game.connect(t), game.connect(t)
	w, _ := h.enter(request{"type": "create", "name": "德", "side": "red", "nation": "germany", "scenario": nationSeatMap()})
	a.enter(request{"type": "join", "name": "奥", "side": "red", "nation": "austria", "code": w.Code})
	checkNationFrame(t, h, "germany", "austria")
	b.send(request{"type": "join", "name": "俄", "side": "blue", "code": w.Code})
	if b.next().Type != "welcome" {
		t.Fatal("Missing welcome")
	}
	for _, p := range []playerConn{h, a, b} {
		checkNationFrame(t, p, "germany", "austria", "russia")
	}
	game.stop()
	game = startGame(t, dir)
	back := game.connect(t)
	back.send(request{"type": "resume", "code": w.Code, "token": w.Token, "side": "blue", "nation": "russia"})
	if back.next().ID != w.ID {
		t.Fatal("Changed seat on resume")
	}
	checkNationFrame(t, back, "germany", "austria", "russia")
}

func TestNationSeatsInvalid(t *testing.T) {
	game := startGame(t, t.TempDir())
	h := game.connect(t)
	h.send(request{"type": "create", "name": "甲", "side": "red", "scenario": nationSeatMap()})
	if got := h.next(); got.Message != "invalid nation" {
		t.Fatal("Missing nation accepted", got.Message)
	}
	w, _ := h.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": nationSeatMap()})
	for _, pair := range [][2]string{{"red", ""}, {"red", "russia"}, {"blue", "germany"}, {"red", "unknown"}} {
		c := game.connect(t)
		c.send(request{"type": "join", "code": w.Code, "name": "乙", "side": pair[0], "nation": pair[1]})
		if got := c.next(); got.Message != "invalid nation" {
			t.Fatal("Invalid nation accepted", got.Message)
		}
	}
}

func TestNationSeatsLegacy(t *testing.T) {
	dir := t.TempDir()
	game := startGame(t, dir)
	h := game.connect(t)
	w, _ := h.enter(request{"type": "create", "name": "甲", "side": "red", "scenario": weightedScenario()})
	game.stop()
	game = startGame(t, dir)
	back := game.connect(t)
	back.send(request{"type": "resume", "code": w.Code, "token": w.Token})
	if back.next().ID != w.ID {
		t.Fatal("Legacy seat lost")
	}
	checkNationFrame(t, back, "")
}
