package server

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"wargame/internal/engine"
)

// 固定双方各两席，手动推进时钟，以便精确检查最后一票和据点胜利的先后顺序。
func votingRoom(t *testing.T) *room {
	t.Helper()
	r := storedRoom(t)
	m := engine.Scenario{Name: "投降表决", Width: 8, Height: 6, VictoryTarget: 1, Cells: make([]engine.Cell, 48)}
	for i := range m.Cells {
		m.Cells[i].Terrain = "plain"
	}
	m.Cells[1].Objective = true
	m.Units = []engine.Unit{
		{ID: "b", Name: "甲", Side: "blue", Kind: "infantry", At: 0, HP: 100, Morale: 100, Supply: 100},
		{ID: "r", Name: "乙", Side: "red", Kind: "infantry", At: 7, HP: 100, Morale: 100, Supply: 100},
	}
	if err := engine.Validate(m); err != nil {
		t.Fatal(err)
	}
	r.state = engine.New(m)
	r.seats = append(r.seats,
		seat{ID: "p2", Side: "blue", Name: "乙", Digest: digest("two")},
		seat{ID: "p3", Side: "red", Name: "丙", Digest: digest("three")},
		seat{ID: "p4", Side: "red", Name: "丁", Digest: digest("four")})
	for i := range r.seats {
		r.seats[i].conn = &client{out: make(chan packet, 12)}
	}
	r.speed = 4
	if err := r.save(); err != nil {
		t.Fatal(err)
	}
	return r
}

func TestSurrenderStorageRollback(t *testing.T) {
	r := votingRoom(t)
	vote := command{Type: "surrender", Action: "vote", RequestID: 42}
	host, ally := r.seats[0].conn, r.seats[1].conn
	if _, msg := r.command(host, vote); msg != "" || !r.seats[0].voted || r.speed != 4 {
		t.Fatalf("unexpected first vote: %s", msg)
	}
	r.step()
	if r.state.Minute != 4 || r.speed != 4 || !r.dirty {
		t.Fatal("pending ballot stopped the clock")
	}
	before, err := json.Marshal(r.state)
	if err != nil {
		t.Fatal(err)
	}
	queued := len(ally.out)
	dir := r.dir
	r.dir = filepath.Join(dir, "missing")
	if _, msg := r.command(ally, vote); msg != "storage error" {
		t.Fatalf("unexpected failed vote result: %q", msg)
	}
	after, err := json.Marshal(r.state)
	if err != nil || !bytes.Equal(before, after) || r.speed != 4 || !r.dirty || !r.seats[0].voted || r.seats[1].voted || len(ally.out) != queued {
		t.Fatal("failed save changed the live game, votes or reply queue")
	}
	r.dir = dir
	saved, err := loadSnapshot(r.path(), r.code)
	if err != nil || saved.State.Winner != "" || saved.State.Surrendered != "" {
		t.Fatalf("failed save changed disk result: %v", err)
	}
	if _, msg := r.command(ally, vote); msg != "" || r.speed != 0 || r.dirty {
		t.Fatalf("commit retry failed: %q", msg)
	}
	saved, err = loadSnapshot(r.path(), r.code)
	if err != nil || saved.State.Surrendered != "blue" || saved.State.Winner != "red" || saved.State.Minute != 4 {
		t.Fatalf("missing final save: %v", err)
	}
	saved.State.Surrendered = "red"
	data, err := json.Marshal(saved)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(r.path(), data, 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := loadSnapshot(r.path(), r.code); err == nil {
		t.Fatal("restored contradictory surrender and winner")
	}
}

func TestSurrenderNaturalVictory(t *testing.T) {
	r := votingRoom(t)
	r.seats[0].voted, r.seats[2].voted = true, true
	r.state.Units[0].At = 1
	r.step()
	if r.speed != 0 || r.state.Winner != "blue" || r.state.Minute != 1 || r.state.Surrendered != "" {
		t.Fatal("victory points did not resolve before the next vote")
	}
	for _, p := range r.seats {
		if p.voted || len(p.conn.out) != 1 {
			t.Fatal("natural victory retained votes or sent extra frames")
		}
	}
	if _, msg := r.command(r.seats[1].conn, command{Type: "surrender", Action: "vote", RequestID: 1}); msg != "game over" {
		t.Fatalf("late surrender changed the result: %s", msg)
	}
	saved, err := loadSnapshot(r.path(), r.code)
	if err != nil || saved.State.Winner != "blue" || saved.State.Surrendered != "" {
		t.Fatalf("natural victory not persisted: %v", err)
	}
}

func TestSurrenderCompetingVotes(t *testing.T) {
	r := votingRoom(t)
	r.seats[0].voted, r.seats[2].voted = true, true
	// 两个阵营同时补齐最后一票，锁内先完成写盘的一方决定结果。
	type result struct{ side, message string }
	start := make(chan struct{})
	results := make(chan result, 2)
	for _, i := range []int{1, 3} {
		p := r.seats[i]
		go func() {
			<-start
			_, msg := r.command(p.conn, command{Type: "surrender", Action: "vote", RequestID: 1})
			results <- result{p.Side, msg}
		}()
	}
	close(start)
	first, second := <-results, <-results
	if first.message != "" {
		first, second = second, first
	}
	if first.message != "" || second.message != "game over" || r.state.Surrendered != first.side || r.state.Winner != second.side || r.speed != 0 {
		t.Fatalf("conflicting decisions: %+v %+v", first, second)
	}
	for _, p := range r.seats {
		if p.voted {
			t.Fatal("opposing vote survived surrender")
		}
	}
	saved, err := loadSnapshot(r.path(), r.code)
	if err != nil || saved.State.Surrendered != first.side || saved.State.Winner != second.side {
		t.Fatalf("competing surrender changed disk result: %v", err)
	}
}
