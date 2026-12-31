package server_test

import (
	"reflect"
	"testing"
)

func groupCommit03(id int, p uint64) request {
	req := batchCommit(id, p)
	req["action"] = "commit-march"
	return req
}

func TestGroupMarchCompetingSeats(t *testing.T) {
	for _, change := range []string{"same", "stop", "reroute", "away-back", "queue", "ownership"} {
		t.Run(change, func(t *testing.T) {
			h, a, f := selectionSeats(t)
			cmd := guardedSelection(f, "preview-waypoints", 30)
			cmd["action"] = "preview-march"
			p := readSelectionPreview(t, h, cmd)
			cur := selectionChanged(t, h, a, change)
			verifySelectionRejected(t, h, a, cur, groupCommit03(31, p.PreviewID), "Preview changed")
			cmd["requestId"] = 32
			verifySelectionRejected(t, h, a, cur, cmd, "Preview changed")
		})
	}
}

func TestGroupMarchPrivateCommit(t *testing.T) {
	g := startGame(t, t.TempDir())
	h, a, r := g.connect(t), g.connect(t), g.connect(t)
	w, _ := h.enter(request{"type": "create", "side": "blue", "name": "甲", "scenario": armyScenario()})
	a.enter(request{"type": "join", "side": "blue", "name": "乙", "code": w.Code})
	h.next()
	_, enemy := r.enter(request{"type": "join", "side": "red", "name": "丙", "code": w.Code})
	h.next()
	a.next()
	cmd := batchPreview(4, 26)
	cmd["action"] = "preview-march"
	p := readSelectionPreview(t, h, cmd)
	a.send(groupCommit03(5, p.PreviewID))
	a.receipt(5, "Preview changed")
	h.send(batchCommit(6, p.PreviewID))
	h.receipt(6, "Preview changed")
	h.send(groupCommit03(7, p.PreviewID))
	f := appliedFrame(t, h)
	h.receipt(7, "")
	if !reflect.DeepEqual(f, appliedFrame(t, a)) || len(f.State.Armies) != 0 {
		t.Fatal("Team state mismatch")
	}
	for _, stop := range p.Stops {
		found := false
		for _, u := range f.State.Units {
			if u.ID == stop.UnitID && len(u.Path) > 0 && u.Path[len(u.Path)-1] == stop.At {
				found = true
			}
		}
		if !found {
			t.Fatal("Incorrect destination")
		}
	}
	verifySelectionRejected(t, h, a, f, groupCommit03(8, p.PreviewID), "Preview changed")
	if !reflect.DeepEqual(enemy.State, r.next().State) {
		t.Fatal("Opponent received march data")
	}
	old := h.batchStops(9, 20)
	h.send(groupCommit03(10, old.PreviewID))
	h.receipt(10, "Preview changed")
	h.accepted(batchCommit(11, old.PreviewID), a)
}

func TestGroupMarchWireAndReceipt(t *testing.T) {
	h, a, f := selectionSeats(t)
	for i, tc := range []struct {
		key    string
		val    any
		reason string
	}{
		{"armyId", 1, "Invalid batch"}, {"unitIds", []string{"b"}, "Invalid batch"}, {"unitIds", []string{"b", "b"}, "Invalid batch"},
		{"unitIds", []string{"b", "r"}, "Unit unavailable"}, {"unitIds", []string{"b", "missing"}, "Unit unavailable"},
		{"target", nil, "Invalid batch"}, {"target", 48, "Invalid batch"}, {"line", []int{1}, "Invalid batch"},
	} {
		cmd := batchPreview(30+i, 26)
		cmd["action"] = "preview-march"
		cmd[tc.key] = tc.val
		h.send(cmd)
		h.receipt(30+i, tc.reason)
	}
	cmd := guardedSelection(f, "preview-waypoints", 50)
	cmd["action"] = "preview-march"
	p := readSelectionPreview(t, h, cmd)
	bad := groupCommit03(51, p.PreviewID)
	bad["stops"] = p.Stops
	verifySelectionRejected(t, h, a, f, bad, "Invalid batch")
	h.send(groupCommit03(52, p.PreviewID))
	result := appliedFrame(t, h)
	checkAppliedAck(t, h, 52, f, result, "b", "b2")
	if !reflect.DeepEqual(result, appliedFrame(t, a)) || result.Revisions.Units["b3"] != f.Revisions.Units["b3"] {
		t.Fatal("Unexpected roster changes")
	}
}
