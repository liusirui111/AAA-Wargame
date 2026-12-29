package server

import (
	"encoding/json"

	"bytes"
	"testing"
	"wargame/internal/engine"
)

// 同一军内有三门炮，甲始终可用、乙可在下一轮受击溃退，丙可在同一分钟回城。
func gunGuardRoom(t *testing.T, breakB, returnC, enabled bool) (*room, *client, *client, *client) {
	t.Helper()
	m := engine.Scenario{Name: "炮兵名单", Width: 8, Height: 6, Cells: make([]engine.Cell, 48)}
	for i := range m.Cells {
		m.Cells[i].Terrain = "plain"
	}
	m.Cells[33] = engine.Cell{Terrain: "town", Objective: true, Owner: "blue"}
	m.Cells[47] = engine.Cell{Terrain: "town", Objective: true, Owner: "red"}
	for i, id := range []string{"a", "b", "c", "r"} {
		m.Units = append(m.Units, engine.Unit{ID: id, Name: id, Side: "blue", Kind: "artillery", At: []int{0, 4, 32, 47}[i], HP: 100, Morale: 100, Supply: 100})
	}
	m.Units[3].Side, m.Units[3].Kind = "red", "infantry"
	if breakB {
		m.Units[3].At = 5
	}
	s := engine.New(m)
	if err := s.CommandArmy("blue", engine.ArmyOrder{Action: "form", ArmyID: 1, UnitIDs: []string{"a", "b", "c"}}); err != nil {
		t.Fatal(err)
	}
	s.Minute = 4
	if breakB {
		s.Units[1].Disruption = 99
	}
	s.Units[0].AutoBarrage, s.Units[1].AutoBarrage = enabled, enabled
	to := 33
	c := &s.Units[2]
	c.AutoBarrage, c.Routed, c.Disruption, c.RoutTo, c.Path = false, true, 100, &to, []int{to}
	if returnC {
		c.Progress = 29.0 / 30
	}
	if err := engine.ValidateState(s); err != nil {
		t.Fatal(err)
	}
	clientFor := func() *client { return &client{out: make(chan packet, 32)} }
	h, a, e := clientFor(), clientFor(), clientFor()
	r := &room{state: s, speed: 1, hostID: "h", seats: []seat{{ID: "h", Side: "blue", conn: h}, {ID: "a", Side: "blue", conn: a}, {ID: "e", Side: "red", conn: e}}}
	r.broadcast()
	return r, h, a, e
}
func TestGunGuardTransition(t *testing.T) {
	for _, tc := range []struct {
		name                     string
		breakB, returnC, enabled bool
	}{
		{"routed", true, false, false}, {"returned", false, true, true}, {"swapped", true, true, false}, {"swappedOff", true, true, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r, h, a, e := gunGuardRoom(t, tc.breakB, tc.returnC, tc.enabled)
			snapshot := func() json.RawMessage {
				var rows []map[string]any
				for _, u := range r.state.ViewFor("blue").Units {
					if u.Side == "blue" && u.Kind == "artillery" && !u.Routed {
						rows = append(rows, map[string]any{"id": u.ID, "autoBarrage": u.AutoBarrage})
					}
				}
				raw, err := json.Marshal(rows)
				if err != nil {
					t.Fatal(err)
				}
				return raw
			}
			req := command{Type: "army", ArmyID: 1, Action: "fire-on", ExpectedGuns: snapshot(), RequestID: 9}
			if tc.enabled {
				req.Action = "fire-off"
			}
			r.step()
			if r.state.Minute != 5 || r.state.Units[1].Routed != tc.breakB || r.state.Units[2].Routed == tc.returnC {
				t.Fatal("Wrong transition")
			}
			if tc.returnC && tc.enabled {
				on := 1
				if _, msg := r.command(a, command{Type: "tactic", UnitID: "c", Target: &on, Action: "auto-barrage", RequestID: 10}); msg != "" {
					t.Fatal(msg)
				}
			}
			state := func() []byte {
				raw, err := json.Marshal([]any{r.state, r.commandReports, r.rosters, r.manualRevisions, r.dirty, len(h.out), len(a.out), len(e.out)})
				if err != nil {
					t.Fatal(err)
				}
				return raw
			}
			before := state()
			if _, msg := r.command(h, req); msg != "Guns changed" || !bytes.Equal(before, state()) {
				t.Fatalf("Stale order changed state: %q", msg)
			}
			req.ExpectedGuns = snapshot()
			oldEnemy := len(e.out)
			if _, msg := r.command(h, req); msg != "" || len(e.out) != oldEnemy {
				t.Fatalf("Fresh order failed or leaked: %q", msg)
			}
			for _, u := range r.state.Units {
				if u.Side == "blue" && u.AutoBarrage != (!u.Routed && !tc.enabled) {
					t.Fatalf("Wrong switch for %s", u.ID)
				}
			}
			if err := engine.ValidateState(r.state); err != nil {
				t.Fatal(err)
			}
		})
	}
}
