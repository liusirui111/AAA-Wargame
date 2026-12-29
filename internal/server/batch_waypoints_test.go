package server_test

import (
	"bytes"
	"encoding/json"
	"reflect"
	"slices"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"wargame/internal/engine"
)

type batchReply struct {
	Type      string                `json:"type"`
	RequestID int                   `json:"requestId"`
	PreviewID uint64                `json:"previewId"`
	Stops     []engine.WaypointStop `json:"stops"`
}

func batchPreview(id, target int) request {
	return request{"type": "army", "armyId": 0, "action": "preview-waypoints", "unitIds": []string{"b2", "b"}, "target": target, "requestId": id}
}
func batchCommit(id int, preview uint64) request {
	return request{"type": "army", "armyId": 0, "action": "commit-waypoints", "previewId": preview, "requestId": id}
}
func (p playerConn) batchStops(id, target int) batchReply {
	p.test.Helper()
	p.send(batchPreview(id, target))
	if err := p.SetReadDeadline(time.Now().Add(4 * time.Second)); err != nil {
		p.test.Fatal(err)
	}
	_, raw, err := p.ReadMessage()
	if err != nil {
		p.test.Fatal(err)
	}
	var msg batchReply
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&msg); err != nil || msg.Type != "waypoint-preview" || msg.RequestID != id || msg.PreviewID == 0 || msg.PreviewID >= 1<<53 || len(msg.Stops) != 2 ||
		msg.Stops[0].UnitID != "b" || msg.Stops[1].UnitID != "b2" || msg.Stops[0].At == msg.Stops[1].At {
		p.test.Fatalf("Invalid private preview: %v %s", err, raw[:min(220, len(raw))])
	}
	return msg
}

func startBatchMarch(host playerConn, peers ...playerConn) *engine.State {
	host.test.Helper()
	host.accepted(request{"type": "order", "unitId": "b", "target": 1, "requestId": 1}, peers...)
	return host.accepted(request{"type": "order", "unitId": "b2", "target": 9, "requestId": 2}, peers...)
}

func TestBatchWaypointPrivateLifecycle(t *testing.T) {
	dir := t.TempDir()
	game := startGame(t, dir)
	host, ally, red := game.connect(t), game.connect(t), game.connect(t)
	w, _ := host.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": armyScenario()})
	ally.enter(request{"type": "join", "name": "乙", "side": "blue", "code": w.Code})
	host.next()
	_, enemy := red.enter(request{"type": "join", "name": "丙", "side": "red", "code": w.Code})
	host.next()
	ally.next()
	before := startBatchMarch(host, ally)
	prior := host.batchStops(3, 18)
	p := host.batchStops(4, 26)
	host.send(batchCommit(5, prior.PreviewID))
	host.receipt(5, "Preview changed")
	for _, other := range []playerConn{ally, red} {
		other.send(batchCommit(6, p.PreviewID))
		other.receipt(6, "Preview changed")
	}
	// 预览和拒绝均不发状态。用一次停表快照检查所有连接。
	same := host.accepted(request{"type": "speed", "speed": 0}, ally)
	if !reflect.DeepEqual(before, same) || !reflect.DeepEqual(red.next().State, enemy.State) {
		t.Fatal("Preview or refusal changed game state")
	}
	updated := host.accepted(batchCommit(7, p.PreviewID), ally)
	for _, stop := range p.Stops {
		for i, u := range before.Units {
			if u.ID == stop.UnitID {
				before.Units[i].Waypoints = []int{stop.At}
			}
		}
	}
	if !reflect.DeepEqual(before, updated) {
		t.Fatal("Committed stops diverged from preview")
	}
	host.send(batchCommit(8, p.PreviewID))
	host.receipt(8, "Preview changed")
	pending := host.batchStops(9, 29)
	host.accepted(request{"type": "speed", "speed": 0}, ally)
	if !reflect.DeepEqual(red.next().State, enemy.State) {
		t.Fatal("Opposing state leaked orders")
	}
	game.stop()
	game = startGame(t, dir)
	back := game.connect(t)
	_, restored := back.enter(request{"type": "resume", "code": w.Code, "token": w.Token})
	if !reflect.DeepEqual(updated, restored.State) {
		t.Fatal("Committed orders changed after restart")
	}
	back.send(batchCommit(10, pending.PreviewID))
	back.receipt(10, "Preview changed")
}

func TestBatchWaypointCompetingSeats(t *testing.T) {
	game := startGame(t, t.TempDir())
	a, b := game.connect(t), game.connect(t)
	w, _ := a.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": armyScenario()})
	b.enter(request{"type": "join", "name": "乙", "side": "blue", "code": w.Code})
	a.next()
	startBatchMarch(a, b)
	seats := []playerConn{a, b}
	plans := []batchReply{a.batchStops(3, 18), b.batchStops(3, 26)}
	start, sent := make(chan struct{}), make(chan error, 2)
	for i, p := range seats {
		go func() { <-start; sent <- p.WriteJSON(batchCommit(4, plans[i].PreviewID)) }()
	}
	close(start)
	for range seats {
		if err := <-sent; err != nil {
			t.Fatal(err)
		}
	}
	one, two := a.next(), b.next()
	if one.Type != "state" || !reflect.DeepEqual(one, two) {
		t.Fatal("Competing commits diverged")
	}
	winner := -1
	for i, plan := range plans {
		count := 0
		for _, stop := range plan.Stops {
			for _, u := range one.State.Units {
				if u.ID == stop.UnitID && slices.Equal(u.Waypoints, []int{stop.At}) {
					count++
				}
			}
		}
		if count == 2 {
			winner = i
		}
	}
	if winner < 0 {
		t.Fatal("No complete batch won")
	}
	seats[winner].receipt(4, "")
	seats[1-winner].receipt(4, "Preview changed")
}

func TestBatchWaypointStaleConnection(t *testing.T) {
	game := startGame(t, t.TempDir())
	host := game.connect(t)
	w, _ := host.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": armyScenario()})
	startBatchMarch(host)
	stale := host.batchStops(3, 24)
	back := game.connect(t)
	back.enter(request{"type": "resume", "code": w.Code, "token": w.Token})
	back.send(batchCommit(4, stale.PreviewID))
	back.receipt(4, "Preview changed")
	fresh := back.batchStops(5, 24)
	changed := back.accepted(request{"type": "tactic", "action": "waypoint", "unitId": "b2", "target": 17, "requestId": 6})
	back.send(batchCommit(7, fresh.PreviewID))
	back.receipt(7, "Preview changed")
	if !reflect.DeepEqual(changed, back.accepted(request{"type": "speed", "speed": 0})) {
		t.Fatal("Stale commit partially updated the queue")
	}
	back.accepted(request{"type": "tactic", "action": "undo-waypoint", "unitId": "b2", "target": -1, "requestId": 8})
	back.send(batchCommit(9, fresh.PreviewID))
	back.receipt(9, "Preview changed")
}

func TestBatchWaypointWireValidation(t *testing.T) {
	game := startGame(t, t.TempDir())
	host := game.connect(t)
	host.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": armyScenario()})
	host.send(batchPreview(1, 26))
	host.receipt(1, "Unit unavailable")
	before := startBatchMarch(host)
	for i, tc := range []struct {
		key    string
		value  any
		reason string
	}{
		{"armyId", nil, "Invalid batch"}, {"armyId", 1, "Invalid batch"}, {"target", nil, "Invalid batch"},
		{"target", -1, "Invalid batch"}, {"target", 1.25, "invalid request"}, {"target", 48, "Invalid batch"},
		{"unitIds", []string{"b"}, "Invalid batch"}, {"unitIds", []string{"b", "b"}, "Invalid batch"},
		{"unitIds", []string{"r", "b"}, "Unit unavailable"}, {"unitIds", []string{"missing", "b"}, "Unit unavailable"},
		{"unitIds", []any{"b", nil}, "Unit unavailable"}, {"side", "red", "Invalid batch"}, {"general", nil, "Invalid batch"},
	} {
		req := batchPreview(i+3, 26)
		req[tc.key] = tc.value
		host.send(req)
		host.receipt(i+3, tc.reason)
	}
	req := batchPreview(16, 26)
	delete(req, "armyId")
	host.send(req)
	host.receipt(16, "Invalid batch")
	raw := `{"type":"army","armyId":0,"action":"preview-waypoints","target":1,"target":26,"unitIds":["b","b2"],"requestId":17}`
	if err := host.WriteMessage(websocket.TextMessage, []byte(raw)); err != nil {
		t.Fatal(err)
	}
	host.receipt(17, "Invalid batch")
	host.send(batchPreview(0, 26))
	host.receipt(0, "Invalid batch")
	p := host.batchStops(18, 0)
	injected := batchCommit(19, p.PreviewID)
	injected["stops"] = p.Stops
	host.send(injected)
	host.receipt(19, "Invalid batch")
	host.send(batchCommit(20, 0))
	host.receipt(20, "Invalid batch")
	if !reflect.DeepEqual(before, host.accepted(request{"type": "speed", "speed": 0})) {
		t.Fatal("Wire rejection mutated the room")
	}
}
