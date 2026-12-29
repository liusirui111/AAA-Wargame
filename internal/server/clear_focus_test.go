package server_test

import (
	"reflect"
	"testing"
)

func TestClearFocus08(t *testing.T)          { checkClearFocus08(t, false) }
func TestClearFocus08Malformed(t *testing.T) { checkClearFocus08(t, true) }
func checkClearFocus08(t *testing.T, malformed bool) {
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
	focus := func(at int) revFrame01 {
		return send(request{"type": "army", "armyId": 8, "action": "focus-fire", "line": []int{at}})
	}
	zero := focus(0)
	revision := func() uint64 {
		h.send(request{"type": "speed", "speed": 0})
		var n uint64
		for _, peer := range []playerConn{h, a} {
			var frame struct{ FocusRevisions map[int]uint64 }
			if err := peer.ReadJSON(&frame); err != nil {
				t.Fatal(err)
			}
			v := frame.FocusRevisions[8]
			if v == 0 || n != 0 && n != v {
				t.Fatal("Missing or divergent focus revision")
			}
			n = v
		}
		return n
	}
	with := func(f revFrame01, v any) request {
		cmd := clear(f, 0)
		cmd["expectedArmy"].(request)["focusRevision"] = v
		return cmd
	}
	if malformed {
		current := zero
		fresh := revision()
		for _, v := range []any{nil, 0, -1, 1.5, "1", true, uint64(1 << 53)} {
			reject(with(current, v), current, "Invalid army order")
		}
		draw := draftRevision01(t, before, "defend", 90)
		draw["expectedArmy"].(request)["focusRevision"] = fresh
		reject(draw, current, "Invalid army order")
		return
	}
	old := revision()
	focus(2)
	current := focus(0)
	if !reflect.DeepEqual(clear(zero, 0), clear(current, 0)) || old == revision() {
		t.Fatal("Invalid ABA fixture")
	}
	reject(with(zero, old), current, "Plan changed")
	prev := revision()
	current = focus(0)
	reject(with(current, prev), current, "Plan changed")
	fresh := revision()
	if revision() != fresh {
		t.Fatal("Reject rotated focus revision")
	}
	army := armyAt(t, h.accepted(with(current, fresh), a), "blue", 8)
	if army.FireAt != nil || army.Mode != "idle" {
		t.Fatal("Fresh clear failed")
	}
}
