package server_test

import (
	"fmt"
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/gorilla/websocket"
	"wargame/internal/engine"
)

func organizeGuardRequest(id int, groups any) request {
	return request{"type": "army", "action": "organize", "armyId": 0, "expectedSectors": groups, "requestId": id}
}

func organizeGuardSeats(t *testing.T) (playerConn, playerConn, *engine.State) {
	t.Helper()
	m := armyScenario()
	m.Units[3].At = 20
	game := startGame(t, t.TempDir())
	h, a := game.connect(t), game.connect(t)
	w, _ := h.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": m})
	a.enter(request{"type": "join", "name": "乙", "side": "blue", "code": w.Code})
	return h, a, h.next().State
}

func TestOrganizeGuardProtocol(t *testing.T) {
	h, a, before := organizeGuardSeats(t)
	// 错区、少报、多报、敌方与未知编号均只能得到同一个过期提示。
	for i, groups := range [][][]string{
		{{"b", "b3"}, {"b2"}, {}}, {{"b"}, {"b3"}, {}}, {{"b", "b2"}, {"b3"}, {"extra"}}, {{"b", "b2"}, {"b3"}, {"r"}},
	} {
		h.send(organizeGuardRequest(10+i, groups))
		h.receipt(10+i, "Sector changed")
	}
	verifySectorUnchanged(t, h, a, before)
	got := h.accepted(organizeGuardRequest(15, [][]string{{"b2", "b"}, {"b3"}, {}}), a)
	if len(got.Armies) != 2 || !slices.Equal(armyAt(t, got, "blue", 1).Members, []string{"b", "b2"}) || !slices.Equal(armyAt(t, got, "blue", 2).Members, []string{"b3"}) {
		t.Fatal("Incorrect membership or ordering")
	}
}

func TestOrganizeGuardInvalid(t *testing.T) {
	h, a, before := organizeGuardSeats(t)
	over := make([]string, 65)
	for i := range over {
		over[i] = fmt.Sprintf("u%d", i)
	}
	for i, value := range []any{
		nil, true, request{}, []string{"b", "b2", "b3"}, [][]string{{"b"}}, [][]string{{"b"}, {}, {}, {}}, [][]string{{"b", "b2"}, {"b3"}, nil},
		[][]string{{}, {}, {}}, [][]string{{"b", "b2", "b2"}, {"b3"}, {}}, [][]string{{"b", "b2"}, {"b3", "b"}, {}},
		[][]string{{"?"}, {}, {}}, [][]string{{""}, {}, {}}, [][]string{{strings.Repeat("a", 49)}, {}, {}}, [][]string{over[:40], over[40:], {}},
		[]any{[]any{nil}, []string{}, []string{}},
	} {
		h.send(organizeGuardRequest(i+1, value))
		h.receipt(i+1, "Invalid army order")
	}
	verifySectorUnchanged(t, h, a, before)
}

func TestOrganizeGuardFields(t *testing.T) {
	h, a, before := organizeGuardSeats(t)
	groups := [][]string{{"b", "b2"}, {"b3"}, {}}
	for i, extra := range []request{
		{"armyId": nil}, {"armyId": 1}, {"unitIds": []string{}}, {"side": "red"}, {"line": nil}, {"general": 0}, {"action": "form"},
		{"expectedRoster": nil}, {"type": "order", "unitId": "b", "target": 1}, {"type": "tactic", "action": "scout", "unitId": "b", "target": 0},
	} {
		cmd := organizeGuardRequest(i+1, groups)
		for key, value := range extra {
			cmd[key] = value
		}
		h.send(cmd)
		h.receipt(i+1, "Invalid army order")
	}
	raw := "{\"type\":\"army\",\"action\":\"organize\",\"armyId\":0,\"expectedSectors\":null,\"expectedSectors\":[[\"b\",\"b2\"],[\"b3\"],[]],\"requestId\":30}"
	if err := h.WriteMessage(websocket.TextMessage, []byte(raw)); err != nil {
		t.Fatal(err)
	}
	h.receipt(30, "Invalid army order")
	verifySectorUnchanged(t, h, a, before)
	legacy := h.accepted(request{"type": "army", "action": "organize", "armyId": 0}, a)
	if len(legacy.Armies) != 2 {
		t.Fatal("Legacy request failed")
	}
}

func TestOrganizeGuardTwoSeats(t *testing.T) {
	h, a, _ := organizeGuardSeats(t)
	cmd := organizeGuardRequest(7, [][]string{{"b", "b2"}, {"b3"}, {}})
	start := make(chan struct{})
	sent := make(chan error, 2)
	for _, seat := range []playerConn{h, a} {
		go func() { <-start; sent <- seat.WriteJSON(cmd) }()
	}
	close(start)
	for range 2 {
		if err := <-sent; err != nil {
			t.Fatal(err)
		}
	}
	x, y := h.next(), a.next()
	if x.Type != "state" || !reflect.DeepEqual(x, y) || len(x.State.Armies) != 2 {
		t.Fatal("Inconsistent team state")
	}
	success, failure := h.next(), a.next()
	if success.Type == "error" {
		success, failure = failure, success
	}
	if success.Type != "ack" || success.RequestID != 7 || failure.Type != "error" || failure.RequestID != 7 || failure.Message != "Already organized" {
		t.Fatal("Expected exactly one commit")
	}
}

func TestOrganizeGuardLongIDs(t *testing.T) {
	m := engine.Scenario{Name: "大图", Width: 96, Height: 64, Cells: make([]engine.Cell, 96*64)}
	for i := range m.Cells {
		m.Cells[i].Terrain = "plain"
	}
	m.Cells[1].Objective = true
	groups := [][]string{{}, {}, {}}
	for i := range 63 {
		id := fmt.Sprintf("%s%02d", strings.Repeat("x", 46), i)
		groups[i/32] = append(groups[i/32], id)
		m.Units = append(m.Units, engine.Unit{ID: id, Side: "blue", Kind: "infantry", Name: "步兵", At: 96 + i, HP: 100, Morale: 100, Supply: 100})
	}
	m.Units = append(m.Units, engine.Unit{ID: "r", Side: "red", Kind: "infantry", Name: "步兵", At: 6143, HP: 100, Morale: 100, Supply: 100})
	game := startGame(t, t.TempDir())
	h := game.connect(t)
	h.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": m})
	got := h.accepted(organizeGuardRequest(5, groups))
	if len(got.Armies) != 2 || !slices.Equal(armyAt(t, got, "blue", 1).Members, groups[0]) || !slices.Equal(armyAt(t, got, "blue", 2).Members, groups[1]) {
		t.Fatal("Maximum roster truncated")
	}
}
