package server_test

import (
	"bytes"
	"encoding/json"
	"reflect"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

func marchQuery(seq any, id string, at any) request {
	return request{"type": "march-preview", "seq": seq, "unitId": id, "target": at}
}
func readMarchReply(t *testing.T, p playerConn, expected request) []byte {
	t.Helper()
	if err := p.SetReadDeadline(time.Now().Add(4 * time.Second)); err != nil {
		t.Fatal(err)
	}
	_, raw, err := p.ReadMessage()
	if err != nil {
		t.Fatal(err)
	}
	data, err := json.Marshal(expected)
	if err != nil {
		t.Fatal(err)
	}
	var got, want map[string]any
	if json.Unmarshal(raw, &got) != nil || json.Unmarshal(data, &want) != nil || !reflect.DeepEqual(got, want) {
		t.Fatalf("Unexpected packet: %s, wanted %s", raw[:min(320, len(raw))], data)
	}
	return raw
}

func TestMarchPreviewFog(t *testing.T) {
	var first []byte
	for _, enemy := range []int{47, 4, 6} {
		m := customScenario()
		m.Units[1].At = enemy
		game := startGame(t, t.TempDir())
		h := game.connect(t)
		_, view := h.enter(request{"type": "create", "side": "blue", "name": "甲", "scenario": m})
		if view.State.Visible[enemy] {
			t.Fatal("Enemy not hidden")
		}
		h.send(marchQuery(9, "b", 6))
		want := marchQuery(9, "b", 6)
		want["from"], want["path"], want["minutes"] = 0, []int{1, 2, 3, 4, 5, 6}, 144
		raw := readMarchReply(t, h, want)
		if first != nil && !bytes.Equal(first, raw) {
			t.Fatal("Hidden occupant changed response bytes")
		}
		first = raw
		for _, id := range []string{"r", "unknown"} {
			h.send(marchQuery(11, id, 1))
			errReply := marchQuery(11, id, 1)
			errReply["error"] = "Not your unit"
			readMarchReply(t, h, errReply)
		}
	}
}

func TestMarchPreviewPrivate(t *testing.T) {
	m := customScenario()
	m.Cells[1].Terrain = "bridge"
	m.Cells[8].Terrain = "river"
	game := startGame(t, t.TempDir())
	h, a, r := game.connect(t), game.connect(t), game.connect(t)
	welcome, _ := h.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": m})
	a.enter(request{"type": "join", "name": "乙", "side": "blue", "code": welcome.Code})
	h.next()
	r.enter(request{"type": "join", "name": "丙", "side": "red", "code": welcome.Code})
	before, ally := h.next(), a.next()
	if !reflect.DeepEqual(before.State, ally.State) {
		t.Fatal("Unexpected team views")
	}
	h.send(marchQuery(3, "b", 1))
	want := marchQuery(3, "b", 1)
	want["from"], want["path"], want["minutes"] = 0, []int{1}, 24
	readMarchReply(t, h, want)
	h.send(marchQuery(4, "b", 8))
	bad := marchQuery(4, "b", 8)
	bad["error"] = "River crossing requires a bridge"
	readMarchReply(t, h, bad)
	// 三席下一包均应是时速广播，不应有预览广播或多余回执。
	h.send(request{"type": "speed", "speed": 0})
	for _, p := range []playerConn{h, a, r} {
		got := p.next()
		if got.Type != "state" || got.State.Minute != 0 {
			t.Fatal("Unexpected side effect or extra packet")
		}
		if p.Conn != r.Conn && !reflect.DeepEqual(got.State, before.State) {
			t.Fatal("Preview mutated state")
		}
	}
	// 独立序号可以与随后正式军令的回执编号相同。
	got := h.accepted(request{"type": "order", "unitId": "b", "target": 1, "requestId": 3}, a)
	if !reflect.DeepEqual(got.Units[0].Path, []int{1}) {
		t.Fatal("Order did not match preview")
	}
}

func TestMarchPreviewValidation(t *testing.T) {
	game := startGame(t, t.TempDir())
	p := game.connect(t)
	p.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": customScenario()})
	for _, seq := range []any{nil, 0, -1, 1.5, "1", int64(1 << 53)} {
		p.send(marchQuery(seq, "b", 0))
		bad := marchQuery(0, "b", 0)
		bad["error"] = "invalid request"
		readMarchReply(t, p, bad)
	}
	for _, field := range []string{"side", "requestId", "speed", "from"} {
		query := marchQuery(14, "b", 0)
		query[field] = 8
		p.send(query)
		bad := marchQuery(14, "b", 0)
		bad["error"] = "invalid request"
		readMarchReply(t, p, bad)
	}
	for _, missing := range []bool{true, false} {
		query := marchQuery(15, "b", nil)
		if missing {
			delete(query, "target")
		}
		p.send(query)
		bad := marchQuery(15, "b", nil)
		bad["error"] = "invalid request"
		readMarchReply(t, p, bad)
	}
	if err := p.WriteMessage(websocket.TextMessage, []byte(`{"type":"march-preview","seq":7,"seq":8,"unitId":"b","target":0}`)); err != nil {
		t.Fatal(err)
	}
	bad := marchQuery(8, "b", 0)
	bad["error"] = "invalid request"
	readMarchReply(t, p, bad)
	seq := int64(1<<53 - 1)
	p.send(marchQuery(seq, "b", 0))
	want := marchQuery(seq, "b", 0)
	want["from"], want["path"], want["minutes"] = 0, []int{}, 0
	readMarchReply(t, p, want)
}
