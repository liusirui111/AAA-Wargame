package server

import (
	"bytes"
	"encoding/json"
	"path/filepath"
	"testing"

	"wargame/internal/engine"
)

func reinforcementRoom(t *testing.T) *room {
	t.Helper()
	r := votingRoom(t)
	m := r.state.Scenario
	m.VictoryTarget = 2
	m.Cells[0] = engine.Cell{Terrain: "town", Objective: true, Owner: "blue"}
	m.Cells[7] = engine.Cell{Terrain: "town", Objective: true, Owner: "red"}
	r.state = engine.New(m)
	r.state.Units[0].HP = 50
	if err := r.save(); err != nil {
		t.Fatal(err)
	}
	return r
}

func TestReinforceStorageRollback(t *testing.T) {
	r := reinforcementRoom(t)
	c := r.seats[0].conn
	amount := 10
	req := command{Type: "tactic", Action: "reinforce", RequestID: 1, UnitID: "b", Target: &amount}
	r.dirty = true
	old, err := json.Marshal(r.state)
	if err != nil {
		t.Fatal(err)
	}
	dir := r.dir
	r.dir = filepath.Join(dir, "missing")
	if _, msg := r.command(c, req); msg != "storage error" {
		t.Fatalf("unexpected save failure result: %q", msg)
	}
	r.dir = dir
	// 同号重试只能重放原错误，避免第一次响应丢失后发生意外购买。
	if _, msg := r.command(c, req); msg != "storage error" {
		t.Fatalf("failed payment changed on replay: %q", msg)
	}
	now, err := json.Marshal(r.state)
	if err != nil || !bytes.Equal(old, now) || !r.dirty || r.speed != 4 {
		t.Fatal("failed reinforcement altered live state")
	}
	for _, p := range r.seats {
		if len(p.conn.out) != 0 {
			t.Fatal("uncommitted reinforcement broadcast")
		}
	}
	before, err := loadSnapshot(r.path(), r.code)
	if err != nil || before.State.Units[0].HP != 50 || before.State.Funds["blue"] != 100 {
		t.Fatalf("stored values changed on failure: %v", err)
	}
	req.RequestID++
	if _, msg := r.command(c, req); msg != "" || r.dirty {
		t.Fatalf("new payment failed: %s", msg)
	}
	after, err := loadSnapshot(r.path(), r.code)
	if err != nil || after.State.Units[0].HP != 60 || after.State.Funds["blue"] != 90 || len(after.State.Events) != len(before.State.Events)+1 {
		t.Fatalf("incomplete reinforcement commit: %v", err)
	}
}

func TestReinforceRoutAndRegroupRestore(t *testing.T) {
	r := reinforcementRoom(t)
	c := r.seats[0].conn
	amount, town := 10, 0
	u := &r.state.Units[0]
	u.At, u.Disruption, u.Routed, u.RoutTo, u.Path = 1, 100, true, &town, []int{0}
	r.state.Cells[1].Objective = false
	r.state.Units[1].At = 3
	r.state.UpdateIntel()
	for id := 1; id <= 2; id++ {
		if err := r.save(); err != nil {
			t.Fatal(err)
		}
		save, err := loadSnapshot(r.path(), r.code)
		if err != nil {
			t.Fatal(err)
		}
		r.state = save.State
		u = &r.state.Units[0]
		view := r.state.ViewFor("blue").Units[0]
		if id == 1 && (!view.Routed || view.RoutTo == nil || *view.RoutTo != 0) || id == 2 && view.RegroupUntil != 30 {
			t.Fatal("lost retreat destination or regrouping time")
		}
		enemy := r.state.ViewFor("red")
		if id == 1 && !enemy.Visible[u.At] {
			t.Fatal("retreating unit must be visible in this test")
		}
		for _, other := range enemy.Units {
			if other.Side == "blue" && (other.Routed || other.RoutTo != nil || other.RegroupUntil != 0 || other.Disruption != 0) {
				t.Fatal("private retreat details leaked")
			}
		}
		req := command{Type: "tactic", Action: "reinforce", RequestID: requestID(id), UnitID: "b", Target: &amount}
		if _, msg := r.command(c, req); msg != "Reinforcement unavailable" || u.HP != 50 || r.state.Funds["blue"] != 100 {
			t.Fatalf("unexpected reinforcement while routed or regrouping: %q", msg)
		}
		if id == 1 {
			u.At, u.Routed, u.RoutTo, u.Path, u.RegroupUntil = 0, false, nil, nil, 30
			r.state.UpdateIntel()
		}
	}
}

func TestReinforceInvalidBalances(t *testing.T) {
	r := reinforcementRoom(t)
	for _, funds := range []map[string]int{{"blue": 20}, {"blue": 100, "red": -1}, {"blue": 101, "red": 100}} {
		r.state.Funds = funds
		if err := r.save(); err != nil {
			t.Fatal(err)
		}
		if _, err := loadSnapshot(r.path(), r.code); err == nil {
			t.Fatal("invalid stored balance accepted")
		}
	}
}

func TestReinforceIncomeAndReceiptLimit(t *testing.T) {
	r := reinforcementRoom(t)
	r.state.Minute, r.speed = 59, 1
	r.state.Funds["blue"] = 0
	r.step()
	if r.state.Minute != 60 || r.state.Funds["blue"] != 5 || r.state.Funds["red"] != 105 || r.state.Units[0].HP != 50 {
		t.Fatal("incorrect town revenue or free healing")
	}
	c := r.seats[0].conn
	amount := 5
	req := command{Type: "tactic", Action: "reinforce", RequestID: 1, UnitID: "b", Target: &amount}
	if _, msg := r.command(c, req); msg != "" {
		t.Fatal(msg)
	}
	// 填满本连接的记录，确保容量限制不会使最早的扣款编号重新生效。
	for id := 2; id <= maxReinforcementReceipts; id++ {
		c.reinforcements[requestID(id)] = reinforcementReceipt{"b", 5, "Insufficient funds"}
	}
	if _, msg := r.command(c, req); msg != "" || r.state.Units[0].HP != 55 || r.state.Funds["blue"] != 0 {
		t.Fatalf("old payment replay failed: %s", msg)
	}
	req.RequestID = maxReinforcementReceipts + 1
	if _, msg := r.command(c, req); msg != "too many requests" {
		t.Fatalf("unexpected receipt limit result: %s", msg)
	}
	save, err := loadSnapshot(r.path(), r.code)
	if err != nil || save.State.Funds["blue"] != 0 || save.State.Funds["red"] != 105 || save.State.Units[0].HP != 55 {
		t.Fatalf("incorrect hour-end save: %v", err)
	}
}
