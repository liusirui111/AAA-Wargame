package server_test

import (
	"bytes"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"testing"
	"time"

	"wargame/internal/engine"
)

type revFrame01 struct {
	Type            string
	State           *engine.State
	ManualRevisions map[int]uint64
}

func readRevision01(t *testing.T, p playerConn) revFrame01 {
	t.Helper()
	if err := p.SetReadDeadline(time.Now().Add(5 * time.Second)); err != nil {
		t.Fatal(err)
	}
	var frame revFrame01
	if err := p.ReadJSON(&frame); err != nil {
		t.Fatal(err)
	}
	if frame.Type != "state" || frame.State == nil || len(frame.State.Armies) != len(frame.ManualRevisions) {
		t.Fatalf("Wrong revision view: %+v", frame)
	}
	for _, a := range frame.State.Armies {
		if n := frame.ManualRevisions[a.ID]; n == 0 || n > 1<<53-1 {
			t.Fatalf("Wrong revision for army %d: %d", a.ID, n)
		}
	}
	return frame
}

func sendRevision01(t *testing.T, p playerConn, cmd request, peers ...playerConn) revFrame01 {
	t.Helper()
	p.send(cmd)
	f := readRevision01(t, p)
	if n, _ := cmd["requestId"].(int); n > 0 {
		p.receipt(n, "")
	}
	for _, peer := range peers {
		if !reflect.DeepEqual(readRevision01(t, peer), f) {
			t.Fatal("Team revision views diverged")
		}
	}
	return f
}

func draftRevision01(t *testing.T, f revFrame01, action string, id int) request {
	t.Helper()
	req := drawWithSnapshot(armyAt(t, f.State, "blue", 8), action, id)
	req["expectedArmy"].(request)["manualRevision"] = f.ManualRevisions[8]
	return req
}

func TestManualRevision01Repeated(t *testing.T) {
	host, ally, _ := armyGuardFixture(t)
	sendRevision01(t, host, request{"type": "army", "action": "defend", "armyId": 8, "line": []int{0, 8}}, ally)
	prev := sendRevision01(t, ally, request{"type": "order", "unitId": "b", "target": 1, "requestId": 8}, host)
	// 已经手操之后，六项快照不再变化。同目标重发和重复停军也必须各自生效一次。
	for i, req := range []request{
		{"type": "order", "unitId": "b", "target": 1},
		{"type": "order", "unitId": "b", "target": 2},
		{"type": "tactic", "action": "waypoint", "unitId": "b", "target": 3},
		{"type": "tactic", "action": "undo-waypoint", "unitId": "b", "target": -1},
		{"type": "order", "unitId": "b", "target": -1},
		{"type": "order", "unitId": "b", "target": -1},
	} {
		req["requestId"] = 20 + i
		now := sendRevision01(t, ally, req, host)
		if now.ManualRevisions[8] != prev.ManualRevisions[8]+1 || !reflect.DeepEqual(armySnapshot(prev.State.Armies[0]), armySnapshot(now.State.Armies[0])) {
			t.Fatalf("Revision not isolated: %d", i)
		}
		if (i == 0 || i == 5) && !reflect.DeepEqual(prev.State, now.State) {
			t.Fatal("Resubmission changed engine state")
		}
		for j, action := range []string{"attack", "defend"} {
			id := 100 + i*2 + j
			host.send(draftRevision01(t, prev, action, id))
			host.receipt(id, "Plan changed")
		}
		if !reflect.DeepEqual(now, sendRevision01(t, host, request{"type": "speed", "speed": 0}, ally)) {
			t.Fatal("Rejected draft mutated state or revision")
		}
		t.Logf("case=%d snapshotEqual=true revisionDelta=1 staleRejected=2", i)
		prev = now
	}
	host.send(request{"type": "tactic", "action": "undo-waypoint", "unitId": "b", "target": -1, "requestId": 81})
	host.receipt(81, "No queued waypoint")
	if !reflect.DeepEqual(prev, sendRevision01(t, host, request{"type": "speed", "speed": 0}, ally)) {
		t.Fatal("Failed command changed revision")
	}
	fresh := sendRevision01(t, host, draftRevision01(t, prev, "attack", 91), ally)
	if fresh.State.Armies[0].Mode != "attack" || len(fresh.State.Armies[0].Manual) != 0 {
		t.Fatal("Fresh draft rejected")
	}
}

func TestManualRevision01Motion(t *testing.T) {
	host, ally, _ := armyGuardFixture(t)
	sendRevision01(t, host, request{"type": "army", "armyId": 8, "action": "defend", "line": []int{0, 8}}, ally)
	sendRevision01(t, ally, request{"type": "order", "unitId": "b", "target": 1, "requestId": 7}, host)
	before := sendRevision01(t, ally, request{"type": "tactic", "unitId": "b", "action": "waypoint", "target": 2, "requestId": 8}, host)
	draft := draftRevision01(t, before, "defend", 10)
	sendRevision01(t, host, request{"type": "speed", "speed": 32}, ally)
	now := readRevision01(t, host)
	if !reflect.DeepEqual(now, readRevision01(t, ally)) || now.ManualRevisions[8] != before.ManualRevisions[8] {
		t.Fatal("Movement changed revision")
	}
	u := now.State.Units[0]
	if u.At != 1 || !slices.Equal(u.Path, []int{2}) || u.Progress <= 0 || len(u.Waypoints) != 0 {
		t.Fatalf("Natural march did not consume the waypoint: %+v", u)
	}
	t.Logf("minute=%d at=%d path=%v progress=%.4f revisionDelta=0", now.State.Minute, u.At, u.Path, u.Progress)
	sendRevision01(t, host, draft, ally)
}

func TestManualRevision01AppendIdleAndSlots(t *testing.T) {
	host, ally, _ := armyGuardFixture(t)
	old := sendRevision01(t, host, request{"type": "army", "armyId": 2, "action": "form", "unitIds": []string{"b3"}}, ally)
	now := sendRevision01(t, ally, request{"type": "order", "unitId": "b", "target": 1, "requestId": 1}, host)
	if now.ManualRevisions[8] != old.ManualRevisions[8]+1 || now.ManualRevisions[2] != old.ManualRevisions[2] || len(armyAt(t, now.State, "blue", 8).Manual) != 0 {
		t.Fatal("Idle unit revision isolation failed")
	}
	host.send(draftRevision01(t, old, "defend", 3))
	host.receipt(3, "Plan changed")
	active := sendRevision01(t, host, draftRevision01(t, now, "defend", 4), ally)
	manual := sendRevision01(t, ally, request{"type": "order", "unitId": "b", "target": 2, "requestId": 5}, host)
	added := sendRevision01(t, host, draftRevision01(t, active, "queue-attack", 6), ally)
	a := armyAt(t, added.State, "blue", 8)
	if len(a.Queue) != 1 || !slices.Equal(a.Manual, []string{"b"}) || !reflect.DeepEqual(manual.State.Units[0], added.State.Units[0]) || !reflect.DeepEqual(manual.ManualRevisions, added.ManualRevisions) {
		t.Fatal("Append interfered with manual order")
	}
	empty := sendRevision01(t, host, request{"type": "army", "armyId": 8, "action": "disband"}, ally)
	if empty.ManualRevisions[8] != 0 {
		t.Fatal("Disbanded slot retained")
	}
	back := sendRevision01(t, host, request{"type": "army", "armyId": 8, "action": "form", "unitIds": []string{"b", "b2"}}, ally)
	if back.ManualRevisions[8] == now.ManualRevisions[8] {
		t.Fatal("Reused slot inherited revision")
	}
	host.send(draftRevision01(t, now, "attack", 7))
	host.receipt(7, "Plan changed")
}

func TestManualRevision01PrivateAndRestart(t *testing.T) {
	dir := t.TempDir()
	game := startGame(t, dir)
	blue, red := game.connect(t), game.connect(t)
	hw, _ := blue.enter(request{"type": "create", "side": "blue", "name": "甲", "scenario": customScenario()})
	red.enter(request{"type": "join", "name": "乙", "side": "red", "code": hw.Code})
	blue.next()
	b := sendRevision01(t, blue, request{"type": "army", "armyId": 8, "action": "defend", "unitIds": []string{"b"}, "line": []int{0}})
	r := sendRevision01(t, red, request{"type": "army", "armyId": 8, "action": "defend", "unitIds": []string{"r"}, "line": []int{7}})
	changed := sendRevision01(t, blue, request{"type": "order", "unitId": "b", "target": 1, "requestId": 11})
	if changed.ManualRevisions[8] != b.ManualRevisions[8]+1 || b.ManualRevisions[8] == r.ManualRevisions[8] {
		t.Fatal("Same-slot counters mixed")
	}
	sendRevision01(t, blue, request{"type": "speed", "speed": 0})
	if !reflect.DeepEqual(r, readRevision01(t, red)) {
		t.Fatal("Enemy observed revision change")
	}
	game.stop()
	raw, err := os.ReadFile(filepath.Join(dir, hw.Code+".json"))
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(bytes.ToLower(raw), []byte("manualrevision")) {
		t.Fatal("Ephemeral revision persisted")
	}
	again := startGame(t, dir).connect(t)
	again.enter(request{"type": "resume", "code": hw.Code, "token": hw.Token})
	restored := sendRevision01(t, again, request{"type": "speed", "speed": 0})
	if restored.ManualRevisions[8] == changed.ManualRevisions[8] || !reflect.DeepEqual(restored.State, changed.State) {
		t.Fatal("Restore changed plan or reused revision")
	}
	again.send(draftRevision01(t, changed, "defend", 8))
	again.receipt(8, "Plan changed")
	sendRevision01(t, again, draftRevision01(t, restored, "attack", 9))
}

func TestManualRevision01Invalid(t *testing.T) {
	host, ally, _ := armyGuardFixture(t)
	before := sendRevision01(t, host, request{"type": "speed", "speed": 0}, ally)
	for i, v := range []any{0, -1, nil, "1", 1.5, 1 << 53, true, []int{1}} {
		cmd := draftRevision01(t, before, "attack", 10+i)
		cmd["expectedArmy"].(request)["manualRevision"] = v
		host.send(cmd)
		host.receipt(10+i, "Invalid army order")
	}
	if !reflect.DeepEqual(before, sendRevision01(t, host, request{"type": "speed", "speed": 0}, ally)) {
		t.Fatal("Malformed request changed state")
	}
}

// 不改变接管意图的指挥设置、自动部署及友军机动不应使手操版本失效。
func TestManualRevision01OtherOrders(t *testing.T) {
	host, ally, _ := armyGuardFixture(t)
	prev := sendRevision01(t, host, request{"type": "army", "armyId": 8, "action": "defend", "line": []int{1, 9}}, ally)
	for _, req := range []request{
		{"type": "army", "action": "doctrine-careful", "armyId": 8},
		{"type": "army", "action": "appoint", "armyId": 8, "general": 1},
		{"type": "army", "action": "sector-2", "armyId": 8},
		{"type": "order", "unitId": "b3", "target": 17},
	} {
		now := sendRevision01(t, ally, req, host)
		if now.ManualRevisions[8] != prev.ManualRevisions[8] {
			t.Fatal("Independent command bumped manual revision")
		}
	}
	for _, req := range []request{
		{"type": "tactic", "unitId": "b", "action": "pass-through", "target": 8},
		{"type": "tactic", "unitId": "b", "action": "dig", "target": -1},
		{"type": "tactic", "unitId": "b", "action": "cancel", "target": -1},
		{"type": "tactic", "unitId": "b", "action": "withdraw", "target": 1},
	} {
		now := sendRevision01(t, ally, req, host)
		if now.ManualRevisions[8] != prev.ManualRevisions[8]+1 {
			t.Fatalf("Manual command did not increment: %v", req)
		}
		prev = now
	}
}

func TestManualRevision01AutoDeployment(t *testing.T) {
	host, ally, _ := armyGuardFixture(t)
	before := sendRevision01(t, host, request{"type": "army", "armyId": 8, "action": "defend", "line": []int{1, 9}}, ally)
	draft := draftRevision01(t, before, "attack", 63)
	sendRevision01(t, host, request{"type": "speed", "speed": 32}, ally)
	now := readRevision01(t, host)
	if !reflect.DeepEqual(now, readRevision01(t, ally)) || now.ManualRevisions[8] != before.ManualRevisions[8] || now.State.Units[0].At == before.State.Units[0].At || len(armyAt(t, now.State, "blue", 8).Manual) != 0 {
		t.Fatal("Automatic march changed manual revision or unit failed to move")
	}
	sendRevision01(t, host, draft, ally)
}
