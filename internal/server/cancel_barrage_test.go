package server

import (
	"encoding/json"
	"testing"
)

func stopBarrageRequest(t *testing.T, r *room) command {
	t.Helper()
	gun := r.state.Units[0]
	expected, err := json.Marshal(map[string]any{"autoAim": gun.AutoAim, "aim": gun.Aim, "until": gun.Until, "unitRevision": r.rosters["blue"].Units[gun.ID]})
	if err != nil {
		t.Fatal(err)
	}
	target := -1
	return command{Type: "tactic", Action: "cancel-barrage", UnitID: gun.ID, Target: &target, ExpectedBarrage: expected, RequestID: 71}
}

func TestCancelBarrageStaleAndFresh(t *testing.T) {
	r, h, a, e := retargetRoom(t, 4)
	old := stopBarrageRequest(t, r)
	rejectRetarget(t, r, e, old, "Not your unit")
	if _, msg := r.command(a, retargetRequest(8, 32)); msg != "" {
		t.Fatal(msg)
	}
	rejectRetarget(t, r, h, old, "Barrage changed")
	fresh := stopBarrageRequest(t, r)
	manual, rev := r.manualRevisions["blue"][1], r.rosters["blue"].Units["b"]
	if _, msg := r.command(h, fresh); msg != "" {
		t.Fatal(msg)
	}
	gun := r.state.Units[0]
	if gun.Stance != "" || gun.Until != 0 || !gun.AutoBarrage || gun.Supply != 75 || gun.ReadyAt != 34 ||
		r.manualRevisions["blue"][1] != manual+1 || r.rosters["blue"].Units["b"] == rev || len(e.out) != 0 {
		t.Fatal("Fresh manual stop changed cooldown, supply, revisions or delivery")
	}
	rejectRetarget(t, r, h, fresh, "Barrage changed")
}

func TestCancelBarrageOriginalSnapshot(t *testing.T) {
	r, h, _, _ := retargetRoom(t, 4)
	for _, key := range []string{"autoAim", "aim", "until", "unitRevision"} {
		t.Run(key, func(t *testing.T) {
			req := stopBarrageRequest(t, r)
			var old map[string]any
			if err := json.Unmarshal(req.ExpectedBarrage, &old); err != nil {
				t.Fatal(err)
			}
			old[key] = map[string]any{"autoAim": false, "aim": 3, "until": 7, "unitRevision": r.rosters["blue"].Units["b"] + 1}[key]
			raw, err := json.Marshal(old)
			if err != nil {
				t.Fatal(err)
			}
			req.ExpectedBarrage = raw
			rejectRetarget(t, r, h, req, "Barrage changed")
		})
	}
	// 下一轮仍瞄准同一格，部队版本未变，旧停止不得影响本轮。
	old := stopBarrageRequest(t, r)
	for r.state.Minute < 31 && r.state.Winner == "" {
		r.state.Step("")
	}
	if u := r.state.Units[0]; !u.AutoAim || u.Aim != 4 || u.Until != 38 {
		t.Fatal("Expected another automatic calibration")
	}
	rejectRetarget(t, r, h, old, "Barrage changed")
}

func TestCancelBarrageAutoNoID(t *testing.T) {
	r, h, a, e := retargetRoom(t, 4)
	req := stopBarrageRequest(t, r)
	req.RequestID = 0
	manual, rev := r.manualRevisions["blue"][1], r.rosters["blue"].Units["b"]
	r.state.Step("")
	if _, msg := r.command(h, req); msg != "" {
		t.Fatal(msg)
	}
	gun := r.state.Units[0]
	if gun.AutoAim || gun.AutoBarrage || gun.Stance != "" || gun.Supply != 75 || gun.ReadyAt != 30 ||
		len(r.state.Armies[0].Manual) != 0 || r.manualRevisions["blue"][1] != manual || r.rosters["blue"].Units["b"] != rev ||
		len(h.out) != 1 || len(a.out) != 1 || len(e.out) != 0 {
		t.Fatal("Automatic stop changed manual control, resources or delivery")
	}
}
