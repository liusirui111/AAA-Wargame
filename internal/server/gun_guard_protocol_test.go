package server_test

import (
	"encoding/json"
	"fmt"
	"reflect"
	"strings"
	"testing"

	"github.com/gorilla/websocket"
	"wargame/internal/engine"
)

func gunGuardSeats(t *testing.T) (playerConn, playerConn) {
	m := armyScenario()
	m.Units[0].Kind, m.Units[2].Kind = "artillery", "artillery"
	game := startGame(t, t.TempDir())
	h, a := game.connect(t), game.connect(t)
	welcome, _ := h.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": m})
	a.enter(request{"type": "join", "name": "乙", "side": "blue", "code": welcome.Code})
	h.next()
	h.accepted(request{"type": "army", "armyId": 1, "action": "form", "unitIds": []string{"b", "b2", "b3"}}, a)
	return h, a
}

func gunRow(id string, on bool) request { return request{"id": id, "autoBarrage": on} }
func gunRequest(id int, rows any) request {
	return request{"type": "army", "armyId": 1, "action": "fire-off", "requestId": id, "expectedGuns": rows}
}

func TestGunGuardProtocol(t *testing.T) {
	h, a := gunGuardSeats(t)
	rows := []request{gunRow("b2", true), gunRow("b", true)}
	for i, bad := range []any{nil, []request{}, true, request{}, []any{nil}, []request{rows[0], rows[0]},
		[]request{{"id": "b"}}, []request{{"id": "b", "autoBarrage": nil}}, []request{{"id": "b", "autoBarrage": 0}},
		[]request{{"id": "b", "autoBarrage": true, "extra": 1}}, []request{gunRow("?", true)}, []request{gunRow(strings.Repeat("x", 49), true)}} {
		h.send(gunRequest(10+i, bad))
		h.receipt(10+i, "Invalid army order")
	}
	for i, extra := range []request{{"armyId": 0}, {"armyId": 9}, {"action": "disband"}, {"type": "tactic"}, {"unitIds": []string{}}, {"general": 0}} {
		cmd := gunRequest(30+i, rows)
		for k, v := range extra {
			cmd[k] = v
		}
		h.send(cmd)
		h.receipt(30+i, "Invalid army order")
	}
	raw := `{"type":"army","action":"fire-off","armyId":1,"expectedGuns":[{"id":"b","autoBarrage":false,"autoBarrage":true},{"id":"b2","autoBarrage":true}],"requestId":40}`
	if err := h.WriteMessage(websocket.TextMessage, []byte(raw)); err != nil {
		t.Fatal(err)
	}
	h.receipt(40, "Invalid army order")
	got := h.accepted(gunRequest(45, rows), a)
	for _, u := range got.Units {
		if u.Side == "blue" && u.AutoBarrage {
			t.Fatal("Unchanged gun")
		}
	}
	// 旧端缺少快照仍按原军号切换。
	got = h.accepted(request{"type": "army", "action": "fire-on", "armyId": 1, "requestId": 46}, a)
	for _, u := range got.Units {
		if u.Side == "blue" && u.Kind == "artillery" && !u.AutoBarrage {
			t.Fatal("Legacy order failed")
		}
	}
}
func TestGunGuardChanged(t *testing.T) {
	h, a := gunGuardSeats(t)
	for i, bad := range [][]request{
		{gunRow("b", true)},
		{gunRow("b", true), gunRow("r", true)},
		{gunRow("b", true), gunRow("unknown", true)},
		{gunRow("b", true), gunRow("b2", true), gunRow("b3", true)},
		{gunRow("b", false), gunRow("b2", false)},
	} {
		h.send(gunRequest(10+i, bad))
		h.receipt(10+i, "Guns changed")
	}
	cmd := gunRequest(17, []request{gunRow("b", true), gunRow("b2", true)})
	cmd["armyId"] = 8
	h.send(cmd)
	h.receipt(17, "Guns changed")
	a.accepted(request{"type": "tactic", "unitId": "b", "action": "auto-barrage", "target": 0, "requestId": 21}, h)
	cmd["armyId"] = 1
	h.send(cmd)
	h.receipt(17, "Guns changed")
	// 原开关与编号须一一匹配，开启门数相同不能放行。
	h.send(gunRequest(22, []request{gunRow("b", true), gunRow("b2", false)}))
	h.receipt(22, "Guns changed")
	h.accepted(gunRequest(23, []request{gunRow("b", false), gunRow("b2", true)}), a)
}

func TestGunGuardTwoSeats(t *testing.T) {
	h, a := gunGuardSeats(t)
	cmd := gunRequest(7, []request{gunRow("b", true), gunRow("b2", true)})
	start := make(chan struct{})
	sent := make(chan error, 2)
	for _, p := range []playerConn{h, a} {
		go func() { <-start; sent <- p.WriteJSON(cmd) }()
	}
	close(start)
	for range 2 {
		if err := <-sent; err != nil {
			t.Fatal(err)
		}
	}
	x, y := h.next(), a.next()
	if x.Type != "state" || !reflect.DeepEqual(x, y) {
		t.Fatal("Wrong broadcast")
	}
	ok, bad := h.next(), a.next()
	if ok.Type == "error" {
		ok, bad = bad, ok
	}
	if ok.Type != "ack" || ok.RequestID != 7 || bad.Type != "error" || bad.Message != "Guns changed" || bad.RequestID != 7 {
		t.Fatal("Expected exactly one commit")
	}
}
func TestGunGuardLongIDs(t *testing.T) {
	m := engine.Scenario{Name: "炮兵长编号", Width: 12, Height: 8, Cells: make([]engine.Cell, 96)}
	for i := range m.Cells {
		m.Cells[i].Terrain = "plain"
	}
	m.Cells[0].Objective = true
	ids := []string{}
	rows := []request{}
	for i := range 63 {
		id := fmt.Sprintf("%s%02d", strings.Repeat("g", 46), i)
		ids = append(ids, id)
		rows = append(rows, gunRow(id, true))
		m.Units = append(m.Units, engine.Unit{ID: id, Side: "blue", Kind: "artillery", Name: "火炮", At: i + 1, HP: 100, Morale: 100, Supply: 100})
	}
	m.Units = append(m.Units, engine.Unit{ID: "r", Side: "red", Kind: "infantry", Name: "步兵", At: 95, HP: 100, Morale: 100, Supply: 100})
	h := startGame(t, t.TempDir()).connect(t)
	h.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": m})
	h.accepted(request{"type": "army", "armyId": 1, "action": "form", "unitIds": ids})
	cmd := gunRequest(3, rows)
	data, err := json.Marshal(cmd)
	if err != nil || len(data) <= 4096 {
		t.Fatal("Unexpected payload")
	}
	t.Logf("payload=%d", len(data))
	got := h.accepted(cmd)
	count := 0
	for _, u := range got.Units {
		if u.Side == "blue" && !u.AutoBarrage {
			count++
		}
	}
	if count != 63 {
		t.Fatalf("Wrong gun count: %d", count)
	}
}
