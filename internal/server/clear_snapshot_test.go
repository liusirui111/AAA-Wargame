package server_test

import (
	"reflect"
	"testing"
)

func TestClearSnapshot08(t *testing.T) {
	for _, kind := range []string{"redraw", "queue", "waypoint", "repeat", "pause", "fresh", "empty", "legacy", "invalid"} {
		t.Run(kind, func(t *testing.T) {
			h, a, initial := planGuardFixture(t)
			old := armyAt(t, initial, "blue", 8)
			if kind == "empty" {
				a.accepted(request{"type": "army", "armyId": 8, "action": "attack", "line": []int{10, 11}}, h)
			}
			manual := request{"type": "order", "unitId": "b2", "target": 9, "requestId": 41}
			a.accepted(manual, h)
			before := sendRevision01(t, a, request{"type": "tactic", "action": "waypoint", "unitId": "b2", "target": 17, "requestId": 42}, h)
			makeCmd := func(id int) request {
				cmd := draftRevision01(t, before, "clear", id)
				delete(cmd, "line")
				cmd["expectedArmy"].(request)["fireAt"] = -1
				return cmd
			}
			cmd := makeCmd(81)
			after := before
			switch kind {
			case "redraw":
				a.accepted(request{"type": "army", "armyId": 8, "action": "defend", "line": []int{10, 11}}, h)
				a.accepted(request{"type": "army", "armyId": 8, "action": "queue-attack", "line": []int{18, 19}}, h)
				a.accepted(manual, h)
				after = sendRevision01(t, a, request{"type": "tactic", "action": "waypoint", "unitId": "b2", "target": 17}, h)
			case "queue":
				after = sendRevision01(t, a, guardedStageRequest(old, "undo-stage", 43), h)
			case "waypoint":
				after = sendRevision01(t, a, request{"type": "tactic", "action": "waypoint", "unitId": "b2", "target": 18}, h)
			case "repeat":
				after = sendRevision01(t, a, manual, h)
			case "pause":
				after = sendRevision01(t, a, request{"type": "army", "armyId": 8, "action": "sector-1"}, h)
				after = sendRevision01(t, a, request{"type": "army", "armyId": 1, "action": "sector-pause"}, h)
			case "invalid":
				for i, v := range []any{nil, 0, -1, 1.5, "1", 1 << 53, "missing", "line", "legacyLine", "nullLine"} {
					bad := makeCmd(100 + i)
					snap := bad["expectedArmy"].(request)
					switch v {
					case "missing":
						delete(snap, "manualRevision")
					case "line":
						bad["line"] = []int{9}
					case "legacyLine":
						delete(bad, "expectedArmy")
						bad["line"] = []int{9}
					case "nullLine":
						bad["line"] = nil
					default:
						snap["manualRevision"] = v
					}
					h.send(bad)
					h.receipt(100+i, "Invalid army order")
				}
				planGuardUnchanged(t, h, a, before.State)
				return
			default:
				if kind == "legacy" {
					delete(cmd, "expectedArmy")
				}
				state := h.accepted(cmd, a)
				army := armyAt(t, state, "blue", 8)
				if army.Mode != "idle" || len(army.Queue)+len(army.Manual) != 0 {
					t.Fatal("Fresh clear incomplete")
				}
				for _, u := range state.Units {
					if u.ID == "b2" && len(u.Path)+len(u.Waypoints) != 0 {
						t.Fatal("Manual route retained on valid clear")
					}
				}
				return
			}
			h.send(cmd)
			h.receipt(81, "Plan changed")
			got := sendRevision01(t, h, request{"type": "speed", "speed": 0}, a)
			if !reflect.DeepEqual(got, after) {
				t.Fatal("Stale clear changed plan, unit orders or revisions")
			}
		})
	}
}

// 同号同线重发、撤编后重建和集火变化均不得被旧清除覆盖。
func TestClearSnapshot08Fire(t *testing.T)          { checkFire08(t, false) }
func TestClearSnapshot08MalformedFire(t *testing.T) { checkFire08(t, true) }
func checkFire08(t *testing.T, malformed bool) {
	g := startGame(t, t.TempDir())
	h, a := g.connect(t), g.connect(t)
	m := armyScenario()
	m.Units[0].At = 1
	m.Units[1].At = 0
	m.Units[4].At = 2
	w, _ := h.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": m})
	a.enter(request{"type": "join", "name": "乙", "side": "blue", "code": w.Code})
	h.next()
	send := func(cmd request) revFrame01 { return sendRevision01(t, a, cmd, h) }
	plan := request{"type": "army", "action": "defend", "armyId": 8, "line": []int{1}, "unitIds": []string{"b"}}
	before := send(plan)
	clear := func(f revFrame01, at int) request {
		cmd := draftRevision01(t, f, "clear", 90)
		delete(cmd, "line")
		cmd["expectedArmy"].(request)["fireAt"] = at
		return cmd
	}
	reject := func(cmd request, f revFrame01, reason string) {
		t.Helper()
		h.send(cmd)
		h.receipt(90, reason)
		if !reflect.DeepEqual(sendRevision01(t, h, request{"type": "speed", "speed": 0}, a), f) {
			t.Fatal("Reject mutated room")
		}
	}
	if malformed {
		for _, v := range []any{nil, -2, 48, 1.5, "0", "missing"} {
			cmd := clear(before, -1)
			part := cmd["expectedArmy"].(request)
			part["fireAt"] = v
			if v == "missing" {
				delete(part, "fireAt")
			}
			reject(cmd, before, "Invalid army order")
		}
		draw := draftRevision01(t, before, "attack", 90)
		draw["expectedArmy"].(request)["fireAt"] = -1
		reject(draw, before, "Invalid army order")
		return
	}
	stale := clear(before, -1)
	same := send(request{"type": "army", "action": "defend", "armyId": 8, "line": []int{1}})
	reject(stale, same, "Plan changed")
	stale = clear(same, -1)
	send(request{"type": "army", "armyId": 8, "action": "disband"})
	rebuilt := send(plan)
	reject(stale, rebuilt, "Plan changed")
	focus := func(at int) revFrame01 {
		return send(request{"type": "army", "armyId": 8, "action": "focus-fire", "line": []int{at}})
	}
	zero := focus(0)
	reject(clear(rebuilt, -1), zero, "Plan changed")
	two := focus(2)
	reject(clear(zero, 0), two, "Plan changed")
	off := send(request{"type": "army", "action": "clear-focus", "armyId": 8})
	reject(clear(two, 2), off, "Plan changed")
	zero = focus(0)
	result := h.accepted(clear(zero, 0), a)
	army := armyAt(t, result, "blue", 8)
	if army.FireAt != nil || army.Mode != "idle" {
		t.Fatal("Current zero target not cleared")
	}
}
