package server_test

import (
	"encoding/json"
	"fmt"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"wargame/internal/engine"
)

func selectionSeats(t *testing.T) (playerConn, playerConn, rosterFrame) {
	t.Helper()
	g := startGame(t, t.TempDir())
	h, a := g.connect(t), g.connect(t)
	w, _ := h.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": armyScenario()})
	a.enter(request{"type": "join", "name": "乙", "side": "blue", "code": w.Code})
	h.next()
	sendRoster(t, h, rosterOrder("b", 1), a)
	f := sendRoster(t, h, rosterOrder("b2", 9), a)
	return h, a, f
}

// 报文与临时框选的普通右键、组合右键和预览一致。特意采用与落点排序相反的部队顺序。
func guardedSelection(f rosterFrame, action string, id int) request {
	cmd := batchPreview(id, 26)
	if action != "preview-waypoints" {
		cmd = request{"type": "army", "armyId": 1, "action": action, "unitIds": []string{"b2", "b"}, "line": []int{4}, "requestId": id}
	}
	if action == "form" {
		delete(cmd, "line")
	}
	cmd["expectedRoster"] = request{"units": []uint64{f.Revisions.Units["b2"], f.Revisions.Units["b"]}}
	return cmd
}

func readSelectionPreview(t *testing.T, h playerConn, cmd request) batchReply {
	t.Helper()
	h.send(cmd)
	if err := h.SetReadDeadline(time.Now().Add(5 * time.Second)); err != nil {
		t.Fatal(err)
	}
	var reply batchReply
	if err := h.ReadJSON(&reply); err != nil || reply.Type != "waypoint-preview" || reply.RequestID != cmd["requestId"] || reply.PreviewID == 0 || len(reply.Stops) != len(cmd["unitIds"].([]string)) {
		t.Fatalf("Unexpected preview: %+v %v", reply, err)
	}
	return reply
}

func verifySelectionRejected(t *testing.T, h, a playerConn, before rosterFrame, cmd request, reason string) {
	t.Helper()
	h.send(cmd)
	h.receipt(cmd["requestId"].(int), reason)
	if !reflect.DeepEqual(before, sendRoster(t, h, request{"type": "speed", "speed": 0}, a)) {
		t.Fatal("Refusal changed team state or revisions")
	}
}

func selectionChanged(t *testing.T, h, a playerConn, change string) rosterFrame {
	t.Helper()
	var dest int
	switch change {
	case "same":
		dest = 9
	case "stop":
		dest = -1
	case "reroute":
		dest = 17
	case "away-back":
		sendRoster(t, a, rosterOrder("b2", 17), h)
		dest = 9
	case "queue":
		return sendRoster(t, a, request{"type": "tactic", "unitId": "b2", "target": 17, "action": "waypoint", "requestId": 51}, h)
	case "ownership":
		return sendRoster(t, a, rosterArmy(2, "form", "b2", "b3"), h)
	default:
		t.Fatal("Unknown change")
	}
	return sendRoster(t, a, request{"type": "order", "unitId": "b2", "target": dest, "requestId": 52}, h)
}

// 乙只改动甲的两支部队之一，整批都应保持原样。刷新后主动重发仍然可用。
func TestBatchSelectionStale(t *testing.T) {
	for _, action := range []string{"preview-waypoints", "defend", "attack", "form", "commit-waypoints"} {
		for _, change := range []string{"same", "stop", "reroute", "away-back", "queue", "ownership"} {
			t.Run(action+"/"+change, func(t *testing.T) {
				h, a, old := selectionSeats(t)
				cmd := guardedSelection(old, action, 31)
				reason := "Plan changed"
				if action == "preview-waypoints" || action == "commit-waypoints" {
					reason = "Preview changed"
				}
				if action == "commit-waypoints" {
					preview := readSelectionPreview(t, h, guardedSelection(old, "preview-waypoints", 30))
					cmd = batchCommit(31, preview.PreviewID)
				}
				current := selectionChanged(t, h, a, change)
				if old.Revisions.Units["b2"] == current.Revisions.Units["b2"] || old.Revisions.Units["b"] != current.Revisions.Units["b"] {
					t.Fatal("Incorrect overlap")
				}
				verifySelectionRejected(t, h, a, current, cmd, reason)
				if action == "commit-waypoints" {
					verifySelectionRejected(t, h, a, current, cmd, reason)
				}
				if action == "defend" || action == "attack" || action == "form" {
					got := sendRoster(t, h, guardedSelection(current, action, 32), a)
					if len(armyAt(t, got.State, "blue", 1).Members) != 2 {
						t.Fatal("Fresh right click rejected")
					}
				}
			})
		}
	}
}

func TestBatchSelectionControls(t *testing.T) {
	for _, action := range []string{"preview-waypoints", "defend", "attack", "form"} {
		for _, which := range []string{"disjoint", "progress"} {
			t.Run(action+"/"+which, func(t *testing.T) {
				h, a, f := selectionSeats(t)
				cmd := guardedSelection(f, action, 42)
				var preview batchReply
				if action == "preview-waypoints" {
					preview = readSelectionPreview(t, h, cmd)
					cmd = batchCommit(43, preview.PreviewID)
				}
				var current rosterFrame
				if which == "progress" {
					sendRoster(t, h, request{"type": "speed", "speed": 1}, a)
					tick := readRoster(t, h)
					if !reflect.DeepEqual(tick, readRoster(t, a)) || !slices.ContainsFunc(tick.State.Units, func(u engine.Unit) bool { return u.ID == "b2" && u.Progress > 0 }) {
						t.Fatal("No movement")
					}
					current = sendRoster(t, h, request{"type": "speed", "speed": 0}, a)
				} else {
					current = sendRoster(t, a, rosterOrder("b3", 17), h)
				}
				for _, id := range []string{"b", "b2"} {
					if current.Revisions.Units[id] != f.Revisions.Units[id] {
						t.Fatal("Unrelated revision changed")
					}
				}
				after := sendRoster(t, h, cmd, a)
				if action == "preview-waypoints" {
					for _, stop := range preview.Stops {
						if !slices.ContainsFunc(after.State.Units, func(u engine.Unit) bool { return u.ID == stop.UnitID && slices.Equal(u.Waypoints, []int{stop.At}) }) {
							t.Fatal("Stop mismatch")
						}
					}
				} else if len(armyAt(t, after.State, "blue", 1).Members) != 2 {
					t.Fatal("Incomplete formation")
				}
			})
		}
	}
}

func TestBatchSelectionFields(t *testing.T) {
	for _, action := range []string{"preview-waypoints", "defend", "attack", "form"} {
		t.Run(action, func(t *testing.T) {
			h, a, f := selectionSeats(t)
			x, y := f.Revisions.Units["b2"], f.Revisions.Units["b"]
			invalid, changed := "Invalid army order", "Plan changed"
			if action == "preview-waypoints" {
				invalid, changed = "Invalid batch", "Preview changed"
			}
			for i, bad := range []any{nil, request{}, request{"army": 1, "units": []uint64{x, y}}, request{"units": []uint64{x}}, request{"units": []uint64{x, 0}}, request{"units": []any{nil, y}}, request{"units": []any{"1", y}}, request{"units": []any{1.5, y}}, request{"units": []uint64{1 << 53, y}}} {
				cmd := guardedSelection(f, action, 60+i)
				cmd["expectedRoster"] = bad
				h.send(cmd)
				h.receipt(60+i, invalid)
			}
			cmd := guardedSelection(f, action, 70)
			cmd["expectedRoster"] = request{"units": []uint64{y, x}}
			h.send(cmd)
			h.receipt(70, changed)
			for i, ids := range [][]string{{"b2", "b2"}, {"b2", "r"}, {"b2", "missing"}} {
				cmd = guardedSelection(f, action, 71+i)
				cmd["unitIds"] = ids
				h.send(cmd)
				if i == 0 {
					h.receipt(71+i, invalid)
				} else {
					h.receipt(71+i, changed)
				}
			}
			raw, err := json.Marshal(guardedSelection(f, action, 74))
			if err != nil {
				t.Fatal(err)
			}
			wire := strings.Replace(string(raw), "\"units\":", "\"units\":[],\"units\":", 1)
			if err := h.WriteMessage(websocket.TextMessage, []byte(wire)); err != nil {
				t.Fatal(err)
			}
			h.receipt(74, invalid)
			if !reflect.DeepEqual(f, sendRoster(t, h, request{"type": "speed", "speed": 0}, a)) {
				t.Fatal("Malformed selection wrote state")
			}
		})
	}
}

// 两席从同一帧出发且只有一支部队重合，抢先提交的一方整批生效。
func TestBatchSelectionPartialRace(t *testing.T) {
	h, a, f := selectionSeats(t)
	one := guardedSelection(f, "defend", 91)
	two := guardedSelection(f, "attack", 91)
	two["armyId"] = 2
	two["unitIds"] = []string{"b2", "b3"}
	two["expectedRoster"] = request{"units": []uint64{f.Revisions.Units["b2"], f.Revisions.Units["b3"]}}
	seats := []playerConn{h, a}
	cmds := []request{one, two}
	start, sent := make(chan struct{}), make(chan error, 2)
	for i, p := range seats {
		go func() { <-start; sent <- p.WriteJSON(cmds[i]) }()
	}
	close(start)
	for range seats {
		if err := <-sent; err != nil {
			t.Fatal(err)
		}
	}
	result := readRoster(t, h)
	if !reflect.DeepEqual(result, readRoster(t, a)) || len(result.State.Armies) != 1 {
		t.Fatal("Partial or divergent assignment")
	}
	army := result.State.Armies[0]
	winner := army.ID - 1
	if winner < 0 || winner > 1 || len(army.Members) != 2 {
		t.Fatal("Missing winner")
	}
	for _, id := range cmds[winner]["unitIds"].([]string) {
		if !slices.Contains(army.Members, id) {
			t.Fatal("Wrong membership")
		}
	}
	seats[winner].receipt(91, "")
	seats[1-winner].receipt(91, "Plan changed")
	if !reflect.DeepEqual(result, sendRoster(t, h, request{"type": "speed", "speed": 0}, a)) {
		t.Fatal("Loser changed room")
	}
}

func TestBatchSelectionLong(t *testing.T) {
	const w, h = 96, 64
	m := engine.Scenario{Name: "长选区", Width: w, Height: h, Cells: make([]engine.Cell, w*h)}
	for i := range m.Cells {
		m.Cells[i].Terrain = "plain"
	}
	m.Cells[100].Objective = true
	ids := make([]string, 63)
	for i := range ids {
		ids[i] = fmt.Sprintf("%s%02d", strings.Repeat("b", 46), i)
		m.Units = append(m.Units, engine.Unit{ID: ids[i], Name: "步兵", Side: "blue", Kind: "infantry", At: w*(h-1) + i, HP: 100, Morale: 100, Supply: 100})
	}
	m.Units = append(m.Units, customScenario().Units[1])
	g := startGame(t, t.TempDir())
	p, _ := g.measured(t, true)
	p.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": m})
	f := sendRoster(t, p, request{"type": "speed", "speed": 0})
	versions := make([]uint64, len(ids))
	for i, id := range ids {
		versions[i] = f.Revisions.Units[id]
	}
	cmd := batchPreview(11, 26)
	cmd["unitIds"] = ids
	cmd["expectedRoster"] = request{"units": versions}
	raw, err := json.Marshal(cmd)
	if err != nil || len(raw) <= 4096 {
		t.Fatal("Missing long selection")
	}
	p.send(cmd)
	p.receipt(11, "Unit unavailable")
	delete(cmd, "target")
	cmd["action"] = "defend"
	cmd["armyId"] = 1
	cmd["line"] = []int{w * (h - 2)}
	cmd["requestId"] = 12
	got := sendRoster(t, p, cmd)
	if len(armyAt(t, got.State, "blue", 1).Members) != len(ids) {
		t.Fatal("Long selection truncated")
	}
}
