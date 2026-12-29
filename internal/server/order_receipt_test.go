package server_test

import (
	"encoding/json"
	"reflect"
	"testing"
	"time"
)

type appliedPair struct {
	Before uint64 `json:"before"`
	After  uint64 `json:"after"`
}

func readAppliedPacket(t *testing.T, p playerConn, kind string) []byte {
	t.Helper()
	if err := p.SetReadDeadline(time.Now().Add(5 * time.Second)); err != nil {
		t.Fatal(err)
	}
	_, data, err := p.ReadMessage()
	if err != nil {
		t.Fatal(err)
	}
	var meta struct {
		Type         string
		AppliedUnits json.RawMessage
	}
	if err := json.Unmarshal(data, &meta); err != nil || meta.Type != kind || kind != "ack" && meta.AppliedUnits != nil {
		t.Fatalf("Unexpected packet: expected %s, got %s, applied=%s, err=%v", kind, meta.Type, meta.AppliedUnits, err)
	}
	return data
}

func appliedFrame(t *testing.T, p playerConn) rosterFrame {
	t.Helper()
	var f rosterFrame
	if err := json.Unmarshal(readAppliedPacket(t, p, "state"), &f); err != nil || f.State == nil || f.Revisions.Units == nil {
		t.Fatalf("Invalid state: %v", err)
	}
	return f
}

func checkAppliedAck(t *testing.T, p playerConn, id int, before, after rosterFrame, ids ...string) {
	t.Helper()
	var wire struct {
		RequestID    int
		AppliedUnits json.RawMessage
	}
	if err := json.Unmarshal(readAppliedPacket(t, p, "ack"), &wire); err != nil || wire.RequestID != id {
		t.Fatalf("Wrong request: got %d want %d, err=%v", wire.RequestID, id, err)
	}
	if len(ids) == 0 {
		if wire.AppliedUnits != nil {
			t.Fatalf("Unexpected applied units: %s", wire.AppliedUnits)
		}
		return
	}
	var proof map[string]appliedPair
	if err := json.Unmarshal(wire.AppliedUnits, &proof); err != nil || len(proof) != len(ids) {
		t.Fatalf("Unexpected proof: %s %v", wire.AppliedUnits, err)
	}
	for _, unit := range ids {
		want := appliedPair{before.Revisions.Units[unit], after.Revisions.Units[unit]}
		if want.Before == 0 || want.After == 0 || want.Before == want.After || proof[unit] != want {
			t.Fatalf("Wrong proof for %s: got %+v want %+v", unit, proof[unit], want)
		}
	}
}

func applyTracked(t *testing.T, h, a playerConn, cmd request, before rosterFrame, ids ...string) rosterFrame {
	t.Helper()
	h.send(cmd)
	f := appliedFrame(t, h)
	if !reflect.DeepEqual(f, appliedFrame(t, a)) {
		t.Fatal("Divergent team state")
	}
	checkAppliedAck(t, h, cmd["requestId"].(int), before, f, ids...)
	return f
}

// 甲暂不读回执，乙先读甲的广播，再用同号命令改动一支参与者和一支被排除的部队。
func TestAppliedUnitsDelayedBatch(t *testing.T) {
	h, a, old := selectionSeats(t)
	preview := readSelectionPreview(t, h, guardedSelection(old, "preview-waypoints", 50))
	h.send(batchCommit(51, preview.PreviewID))
	committed := appliedFrame(t, a)
	if committed.Revisions.Units["b3"] != old.Revisions.Units["b3"] {
		t.Fatal("Unselected unit changed")
	}
	a.send(request{"type": "order", "unitId": "b2", "target": -1, "requestId": 51})
	stopped := appliedFrame(t, a)
	checkAppliedAck(t, a, 51, committed, stopped, "b2")
	a.send(rosterOrder("b3", 17))
	later := appliedFrame(t, a)
	checkAppliedAck(t, a, 18, stopped, later, "b3")
	if !reflect.DeepEqual(committed, appliedFrame(t, h)) {
		t.Fatal("Commit frame missing")
	}
	checkAppliedAck(t, h, 51, old, committed, "b", "b2")
	if !reflect.DeepEqual(stopped, appliedFrame(t, h)) || !reflect.DeepEqual(later, appliedFrame(t, h)) {
		t.Fatal("Subsequent teammate changes lost")
	}
	t.Logf("b2 versions: before=%d committed=%d later=%d", old.Revisions.Units["b2"], committed.Revisions.Units["b2"], later.Revisions.Units["b2"])
	verifySelectionRejected(t, h, a, later, guardedSelection(committed, "defend", 52), "Plan changed")
	h.send(batchCommit(53, preview.PreviewID))
	var failure struct {
		RequestID int
		Message   string
	}
	if err := json.Unmarshal(readAppliedPacket(t, h, "error"), &failure); err != nil || failure.RequestID != 53 || failure.Message != "Preview changed" {
		t.Fatal("Unexpected duplicate commit response")
	}
}

func TestAppliedUnitsSuccessiveBatches(t *testing.T) {
	h, a, before := selectionSeats(t)
	for i, target := range []int{26, 35} {
		preview := batchPreview(30+i*2, target)
		preview["expectedRoster"] = request{"units": []uint64{before.Revisions.Units["b2"], before.Revisions.Units["b"]}}
		plan := readSelectionPreview(t, h, preview)
		before = applyTracked(t, h, a, batchCommit(31+i*2, plan.PreviewID), before, "b", "b2")
		for _, u := range before.State.Units {
			if (u.ID == "b" || u.ID == "b2") && len(u.Waypoints) != i+1 {
				t.Fatal("Incorrect waypoint count")
			}
		}
	}
	applyTracked(t, h, a, guardedSelection(before, "defend", 34), before, "b", "b2")
}

func TestAppliedUnitsSingle(t *testing.T) {
	h, a, f := selectionSeats(t)
	for i, cmd := range []request{
		rosterOrder("b2", 9),
		{"type": "tactic", "unitId": "b2", "action": "waypoint", "target": 17},
		{"type": "tactic", "unitId": "b2", "action": "undo-waypoint", "target": -1},
		{"type": "order", "unitId": "b2", "target": -1},
		{"type": "order", "unitId": "b2", "target": -1},
	} {
		cmd["requestId"] = 40 + i
		f = applyTracked(t, h, a, cmd, f, "b2")
	}
}

func TestAppliedUnitsMembership(t *testing.T) {
	h, a, f := selectionSeats(t)
	id := 60
	issue := func(cmd request, ids ...string) {
		t.Helper()
		id++
		cmd["requestId"] = id
		f = applyTracked(t, h, a, cmd, f, ids...)
	}
	issue(rosterArmy(1, "form", "b"), "b")
	issue(rosterArmy(1, "assign", "b", "b2"), "b2")
	issue(request{"type": "army", "action": "defend", "armyId": 1, "line": []int{3, 4}})
	issue(rosterArmy(1, "pause"))
	issue(rosterArmy(1, "resume"))
	issue(request{"type": "order", "unitId": "b", "target": -1}, "b")
	issue(rosterArmy(1, "return-unit", "b"))
	issue(guardedJoin(f, 72, 1, "b3"), "b3")
	issue(rosterArmy(1, "remove", "b3"), "b3")
	issue(rosterArmy(1, "disband"), "b", "b2")
}

// 红方和队友均只能收到各自正常视图。被拒绝命令、零号和补员重放都不能签发部队版本。
func TestAppliedUnitsPrivacy(t *testing.T) {
	g := startGame(t, t.TempDir())
	h, a, red := g.connect(t), g.connect(t), g.connect(t)
	w, _ := h.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": armyScenario()})
	a.enter(request{"type": "join", "name": "乙", "side": "blue", "code": w.Code})
	h.next()
	red.enter(request{"type": "join", "name": "丙", "side": "red", "code": w.Code})
	old := appliedFrame(t, h)
	appliedFrame(t, a)
	f := applyTracked(t, h, a, rosterOrder("b", 1), old, "b")
	h.send(request{"type": "order", "unitId": "r", "target": 6, "requestId": 45})
	readAppliedPacket(t, h, "error")
	h.send(request{"type": "army", "action": "form", "armyId": 1, "unitIds": []string{"b2"}, "requestId": 0})
	after := appliedFrame(t, h)
	if !reflect.DeepEqual(after, appliedFrame(t, a)) {
		t.Fatal("Legacy state mismatch")
	}
	h.send(request{"type": "speed", "speed": 0})
	if !reflect.DeepEqual(after, appliedFrame(t, h)) || !reflect.DeepEqual(after, appliedFrame(t, a)) {
		t.Fatal("Unexpected extra receipt")
	}
	enemy := appliedFrame(t, red)
	if enemy.Revisions.Units["b"] != 0 || enemy.Revisions.Units["r"] == 0 || enemy.Revisions.Units["r"] == f.Revisions.Units["b"] {
		t.Fatal("Leaked team revisions")
	}
}

func TestAppliedUnitsReinforcementReplay(t *testing.T) {
	dir, w := damagedRoom(t, weightedScenario(), nil)
	g := startGame(t, dir)
	h := g.connect(t)
	h.enter(request{"type": "resume", "code": w.Code, "token": w.Token})
	h.send(refill(42, "b", 10))
	f := appliedFrame(t, h)
	checkAppliedAck(t, h, 42, f, f)
	h.send(refill(42, "b", 10))
	checkAppliedAck(t, h, 42, f, f)
	h.send(request{"type": "speed", "speed": 0})
	if !reflect.DeepEqual(f, appliedFrame(t, h)) {
		t.Fatal("Replayed reinforcement changed state")
	}
}
