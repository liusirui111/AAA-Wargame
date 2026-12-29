package server

import (
	"encoding/json"
	"testing"
	"wargame/internal/engine"
)

// 双方复用军号，蓝方步兵可在零号格和二号格之间切换集火。
func focusGuardRoom(t *testing.T) (*room, *client, *client, *client) {
	t.Helper()
	m := engine.Scenario{Name: "集火演练", Width: 8, Height: 6, Cells: make([]engine.Cell, 48)}
	for i := range m.Cells {
		m.Cells[i].Terrain = "plain"
	}
	m.Cells[27] = engine.Cell{Terrain: "plain", Objective: true, Owner: "blue"}
	m.Cells[28] = engine.Cell{Terrain: "town", Objective: true, Owner: "red"}
	for i, pos := range []int{1, 0, 2} {
		m.Units = append(m.Units, engine.Unit{ID: []string{"gun", "west", "east"}[i], At: pos, Name: "试验", Side: []string{"blue", "red", "red"}[i], Kind: "infantry", HP: 100, Supply: 100, Morale: 100})
	}
	s := engine.New(m)
	for _, cmd := range []struct {
		side, id string
		at       int
	}{{"blue", "gun", 1}, {"red", "west", 0}} {
		if err := s.CommandArmy(cmd.side, engine.ArmyOrder{Action: "defend", ArmyID: 3, Line: []int{cmd.at}, UnitIDs: []string{cmd.id}}); err != nil {
			t.Fatal(err)
		}
	}
	peer := func() *client { return &client{out: make(chan packet, 32)} }
	a, b, e := peer(), peer(), peer()
	r := &room{state: s, hostID: "a", seats: []seat{{ID: "a", Side: "blue", conn: a}, {ID: "b", Side: "blue", conn: b}, {ID: "e", Side: "red", conn: e}}}
	r.broadcast()
	return r, a, b, e
}

func focusGuardOrder(t *testing.T, r *room, at int) command {
	t.Helper()
	raw, err := json.Marshal(r.focusStamps["blue"][3].revision)
	if err != nil {
		t.Fatal(err)
	}
	cmd := command{Type: "army", ArmyID: 3, Action: "clear-focus", ExpectedFocusRevision: raw, RequestID: 23}
	if at >= 0 {
		cmd.Action = "focus-fire"
		cmd.Line = []*int{&at}
	}
	return cmd
}

func TestFocusGuardReissue(t *testing.T) {
	r, a, b, e := focusGuardRoom(t)
	run := func(c *client, cmd command) {
		t.Helper()
		if _, msg := r.command(c, cmd); msg != "" {
			t.Fatal(msg)
		}
	}
	old := focusGuardOrder(t, r, 2)
	run(b, focusGuardOrder(t, r, 0))
	rejectRetarget(t, r, a, old, "Focus changed")
	cancel := focusGuardOrder(t, r, -1)
	rejectRetarget(t, r, e, cancel, "Focus changed")
	run(b, focusGuardOrder(t, r, 2))
	rejectRetarget(t, r, a, cancel, "Focus changed")
	run(b, focusGuardOrder(t, r, 0))
	rejectRetarget(t, r, a, cancel, "Focus changed")
	cancel = focusGuardOrder(t, r, -1)
	same := focusGuardOrder(t, r, 0)
	same.ExpectedFocusRevision = nil
	run(b, same)
	rejectRetarget(t, r, a, cancel, "Focus changed")
	if len(e.out) != 1 {
		t.Fatal("Opponent received friendly orders")
	}
	run(a, focusGuardOrder(t, r, -1))
	if r.state.Armies[0].FireAt != nil {
		t.Fatal("Fresh cancellation failed")
	}
}

func TestFocusGuardLifecycle(t *testing.T) {
	r, a, b, _ := focusGuardRoom(t)
	run := func(cmd command) {
		t.Helper()
		if _, msg := r.command(b, cmd); msg != "" {
			t.Fatal(msg)
		}
	}
	first := focusGuardOrder(t, r, 0)
	run(command{Type: "army", ArmyID: 3, Action: "sector-1"})
	r.speed = 1
	r.step()
	r.speed = 0
	run(first)
	old := focusGuardOrder(t, r, -1)
	// 只剩的射手被手动接管，原目标应由引擎自动清除。
	at := -1
	run(command{Type: "tactic", Action: "dig", UnitID: "gun", Target: &at, RequestID: 4})
	if r.state.Armies[0].FireAt != nil || r.focusStamps["blue"][3].at != -1 {
		t.Fatal("Automatic focus expiry missing")
	}
	rejectRetarget(t, r, a, old, "Focus changed")
	before := focusGuardOrder(t, r, 2)
	run(command{Type: "army", Action: "disband", ArmyID: 3})
	rejectRetarget(t, r, a, before, "Invalid army order")
	run(command{Type: "army", Action: "form", ArmyID: 3, UnitIDs: []string{"gun"}})
	rejectRetarget(t, r, a, before, "Focus changed")
	run(focusGuardOrder(t, r, 2))
	if err := engine.ValidateState(r.state); err != nil {
		t.Fatal(err)
	}
}
