package server

import (
	"bytes"
	"encoding/json"
	"fmt"
	"slices"
	"testing"

	"wargame/internal/engine"
)

// 用真实自动选敌、结算和冷却推进两次校射，隔离网络时钟。
func retargetRoom(t *testing.T, minute int) (*room, *client, *client, *client) {
	t.Helper()
	m := engine.Scenario{Name: "炮兵演习", Width: 8, Height: 6, Cells: make([]engine.Cell, 48)}
	for i := range m.Cells {
		m.Cells[i].Terrain = "plain"
	}
	m.Cells[27] = engine.Cell{Terrain: "plain", Objective: true, Owner: "blue"}
	m.Cells[28] = engine.Cell{Terrain: "town", Objective: true, Owner: "red"}
	m.Units = []engine.Unit{
		{ID: "b", Name: "炮兵", At: 0, Kind: "artillery", Side: "blue", HP: 100, Morale: 100, Supply: 100},
		{ID: "r", Name: "步兵", At: 4, Kind: "infantry", Side: "red", HP: 100, Morale: 100, Supply: 100},
		{ID: "watch", Name: "骑兵", At: 1, Kind: "cavalry", Side: "blue", HP: 100, Morale: 100, Supply: 100},
	}
	s := engine.New(m)
	if err := s.CommandArmy("blue", engine.ArmyOrder{Action: "defend", ArmyID: 1, Line: []int{0}, UnitIDs: []string{"b"}}); err != nil {
		t.Fatal(err)
	}
	for range minute {
		s.Step("")
	}
	if s.Minute != minute {
		t.Fatalf("Unexpected battle end at %d", s.Minute)
	}
	clientFor := func() *client { return &client{out: make(chan packet, 16)} }
	h, a, e := clientFor(), clientFor(), clientFor()
	r := &room{state: s, hostID: "h", seats: []seat{{ID: "h", Side: "blue", conn: h}, {ID: "a", Side: "blue", conn: a}, {ID: "e", Side: "red", conn: e}}}
	r.rosterView("blue")
	r.rosterView("red")
	r.manualRevisionView("blue")
	return r, h, a, e
}

func retargetRequest(until, target int) command {
	return command{Type: "tactic", Action: "retarget-barrage", UnitID: "b", Target: &target, ExpectedAutoUntil: json.RawMessage(fmt.Sprint(until)), RequestID: 7}
}

func rejectRetarget(t *testing.T, r *room, c *client, req command, want string) {
	t.Helper()
	state := func() []byte {
		data, err := json.Marshal([]any{r.state, r.commandReports, r.dirty, r.rosters, r.manualRevisions, len(r.seats[0].conn.out), len(r.seats[1].conn.out), len(r.seats[2].conn.out)})
		if err != nil {
			t.Fatal(err)
		}
		return data
	}
	before := state()
	if _, msg := r.command(c, req); msg != want {
		t.Fatalf("Got %q, want %q", msg, want)
	}
	if !bytes.Equal(before, state()) {
		t.Fatal("Refusal changed state, revisions or outgoing messages")
	}
}

func TestRetargetBarrageWithinWindow(t *testing.T) {
	r, h, a, e := retargetRoom(t, 7)
	old := r.state.Units[0]
	if !old.AutoAim || old.Until != 8 || old.Supply != 75 || r.state.Vision("blue")[32] {
		t.Fatal("Expected automatic preparation and hidden new target")
	}
	rejectRetarget(t, r, h, retargetRequest(8, 1), "Barrage out of range")
	rejectRetarget(t, r, h, retargetRequest(9, 32), "Barrage changed")
	rejectRetarget(t, r, e, retargetRequest(8, 32), "Not your unit")
	missing := retargetRequest(8, 32)
	missing.UnitID = "absent"
	rejectRetarget(t, r, h, missing, "Not your unit")
	rev := r.rosters["blue"].Units["b"]
	manual := r.manualRevisions["blue"][1]
	if _, msg := r.command(h, retargetRequest(8, 32)); msg != "" {
		t.Fatal(msg)
	}
	u := r.state.Units[0]
	if u.Supply != old.Supply || u.AutoAim || u.Aim != 32 || u.Until != 15 || u.ReadyAt != 37 || !slices.Contains(r.state.Armies[0].Manual, "b") {
		t.Fatalf("Wrong retarget: %+v", u)
	}
	if len(h.out) != 2 || len(a.out) != 1 || len(e.out) != 0 || manual == r.manualRevisions["blue"][1] || rev == r.rosters["blue"].Units["b"] {
		t.Fatal("Invalid delivery or revision change")
	}
	<-h.out
	var reply struct {
		Type         string
		RequestID    int
		AppliedUnits map[string]appliedUnit
	}
	if err := json.Unmarshal((<-h.out).data, &reply); err != nil || reply.Type != "ack" || reply.RequestID != 7 || reply.AppliedUnits["b"].Before != rev || reply.AppliedUnits["b"].After != r.rosters["blue"].Units["b"] {
		t.Fatal("Wrong acknowledgment")
	}
	rejectRetarget(t, r, a, retargetRequest(8, 32), "Barrage changed")
	rejectRetarget(t, r, a, retargetRequest(15, 32), "Barrage changed")
}

func TestRetargetBarrageExpired(t *testing.T) {
	for _, minute := range []int{8, 29, 30, 31} {
		t.Run(fmt.Sprint(minute), func(t *testing.T) {
			r, h, _, _ := retargetRoom(t, minute)
			old := r.state.Units[0]
			if minute <= 30 && (old.AutoAim || old.ReadyAt != 30) {
				t.Fatal("Expected original cooldown")
			}
			if minute == 31 && (!old.AutoAim || old.Until != 38 || old.Aim != 4) {
				t.Fatal("Expected another automatic shot on the same target")
			}
			rejectRetarget(t, r, h, retargetRequest(8, 32), "Barrage changed")
			switch minute {
			case 30:
				// 同一时刻只有新发出的普通炮击允许重新收取补给。
				req := retargetRequest(8, 32)
				req.ExpectedAutoUntil = nil
				req.Action = "barrage"
				if _, msg := r.command(h, req); msg != "" {
					t.Fatal(msg)
				}
				if r.state.Units[0].Supply != old.Supply-25 {
					t.Fatal("Legacy barrage no longer charges the normal cost")
				}
			case 31:
				if _, msg := r.command(h, retargetRequest(38, 32)); msg != "" {
					t.Fatal(msg)
				}
				if r.state.Units[0].Supply != old.Supply {
					t.Fatal("Current retarget charged twice")
				}
			}
		})
	}
}

func TestRetargetBarrageCanceled(t *testing.T) {
	r, h, a, _ := retargetRoom(t, 3)
	off := 0
	if _, msg := r.command(a, command{Type: "tactic", Action: "auto-barrage", UnitID: "b", Target: &off, RequestID: 4}); msg != "" {
		t.Fatal(msg)
	}
	rejectRetarget(t, r, h, retargetRequest(8, 32), "Barrage changed")
}

func TestRetargetBarrageNoID(t *testing.T) {
	r, h, a, e := retargetRoom(t, 3)
	req := retargetRequest(8, 32)
	req.RequestID = 0
	if _, msg := r.command(h, req); msg != "" {
		t.Fatal(msg)
	}
	if len(h.out) != 1 || len(a.out) != 1 || len(e.out) != 0 {
		t.Fatal("Unnumbered retarget leaked to opponent")
	}
}
