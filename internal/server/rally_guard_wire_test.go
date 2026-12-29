package server_test

import "testing"

func TestRallyLegacyOverwrite12(t *testing.T) {
	game := startGame(t, t.TempDir())
	h, a := game.connect(t), game.connect(t)
	w, _ := h.enter(request{"type": "create", "side": "blue", "name": "甲", "scenario": rallyScenario()})
	a.enter(request{"type": "join", "side": "blue", "name": "乙", "code": w.Code})
	h.next()
	h.accepted(townOrder(1, 8, "recruit"), a)
	stale := rallyRequest(3)
	stale["rallyAt"] = 2
	h.accepted(rallyRequest(2), a)
	got := a.accepted(stale, h)
	if *got.Musters[0].RallyAt != 2 {
		t.Fatal("Legacy behavior changed")
	}
	t.Log("Legacy stale order replaced target 0 with 2")
}
func TestRallySnapshot12(t *testing.T) {
	game := startGame(t, t.TempDir())
	h, a := game.connect(t), game.connect(t)
	w, _ := h.enter(request{"type": "create", "side": "blue", "name": "甲", "scenario": rallyScenario()})
	a.enter(request{"type": "join", "side": "blue", "name": "乙", "code": w.Code})
	h.next()
	h.accepted(townOrder(1, 8, "recruit"), a)
	cmd := func(id, old, to int) request {
		v := rallyRequest(id)
		v["expectedReadyAt"], v["expectedRallyAt"] = 180, old
		if to < 0 {
			delete(v, "rallyAt")
			v["action"] = "clear-rally"
		} else {
			v["rallyAt"] = to
		}
		return v
	}
	reject := func(v request, msg string) { t.Helper(); a.send(v); a.receipt(v["requestId"].(int), msg) }
	before := h.accepted(cmd(2, -1, 0), a)
	reject(cmd(3, -1, 2), "Rally changed")
	same := a.accepted(cmd(4, -1, 0), h)
	if len(same.Events) != len(before.Events) || *same.Musters[0].RallyAt != 0 {
		t.Fatal("Duplicate target changed state")
	}
	h.accepted(cmd(5, 0, 2), a)
	reject(cmd(6, 0, -1), "Rally changed")
	v := cmd(7, 2, 2)
	v["expectedReadyAt"] = 179
	reject(v, "Training changed")
	cleared := a.accepted(cmd(8, 2, -1), h)
	again := h.accepted(cmd(9, 2, -1), a)
	if again.Musters[0].RallyAt != nil || len(cleared.Events) != len(again.Events) {
		t.Fatal("Duplicate clear changed state")
	}
	for i, field := range []string{"expectedReadyAt", "expectedRallyAt"} {
		v := cmd(10+i, -1, 0)
		delete(v, field)
		reject(v, "invalid request")
		v = cmd(12+i, -1, 0)
		v[field] = nil
		reject(v, "invalid request")
	}
	reject(cmd(14, -2, 0), "invalid request")
	reject(cmd(15, 48, 0), "invalid request")
	reject(cmd(16, -1, 6), "Invalid rally point")
	h.accepted(cmd(17, -1, 0), a)
}
