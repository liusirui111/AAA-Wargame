package server

import (
	"bytes"
	"encoding/json"
	"fmt"

	"testing"
	"time"
)

func pingTestRoom(t *testing.T) *room {
	t.Helper()
	r := storedRoom(t)
	r.seats[0].conn = &client{out: make(chan packet, 8)}
	for i, side := range []string{"blue", "red", "blue"} {
		id := fmt.Sprintf("mate%d", i)
		r.seats = append(r.seats, seat{ID: id, Side: side, Name: id, Digest: digest(id), conn: &client{out: make(chan packet, 8)}})
	}
	return r
}

func TestTeamPingCooldown(t *testing.T) {
	r := pingTestRoom(t)
	at := 0
	now := time.Unix(1700000000, 0)
	for _, tc := range []struct {
		seat    int
		elapsed time.Duration
		want    string
	}{
		{0, 0, ""}, {0, 3*time.Second - time.Nanosecond, "too many requests"}, {1, time.Second, ""}, {0, 3 * time.Second, ""},
	} {
		if got := r.teamPing(tc.seat, &at, now.Add(tc.elapsed)); got != tc.want {
			t.Fatalf("Cooldown at %v: got %q want %q", tc.elapsed, got, tc.want)
		}
	}
	for i, p := range r.seats {
		want := 3
		if p.Side == "red" {
			want = 0
		}
		if len(p.conn.out) != want {
			t.Fatalf("Unexpected delivery count for seat %d", i)
		}
	}
}

func TestTeamPingLifecycle(t *testing.T) {
	r := pingTestRoom(t)
	at := len(r.state.Cells) - 1
	p := r.seats[0].conn
	send := func(c *client, want string) {
		t.Helper()
		if removed, msg := r.command(c, command{Type: "ping", At: &at}); removed || msg != want {
			t.Fatalf("Got %q, want %q", msg, want)
		}
	}
	r.state.Winner = "red"
	send(p, "game over")
	r.state.Winner = ""
	r.solo = true
	send(p, "teammate required")
	r.solo = false
	ally := r.seats[1].conn
	r.seats[1].conn = nil
	r.seats[3].conn = nil
	send(p, "teammate required")
	if !r.seats[0].lastPing.IsZero() || len(p.out) != 0 {
		t.Fatal("Rejected signal consumed cooldown or sent a packet")
	}
	r.seats[1].conn = ally
	send(p, "")
	replacement := &client{out: make(chan packet, 8)}
	r.seats[0].conn = replacement
	send(p, "session replaced")
	send(replacement, "too many requests")
	if len(p.out) != 1 || len(ally.out) != 1 || len(replacement.out) != 0 || len(r.seats[2].conn.out) != 0 {
		t.Fatal("Signal copied to unrelated connection")
	}
}

func TestTeamPingNoHistory(t *testing.T) {
	r := pingTestRoom(t)
	snapshotData := func() []byte {
		t.Helper()
		data, err := json.Marshal(snapshot{Version: snapshotVersion, Code: r.code, HostID: r.hostID, Seats: r.seats, LastActive: r.lastActive, State: r.state})
		if err != nil {
			t.Fatal(err)
		}
		return data
	}
	before := snapshotData()
	at := 0
	if _, msg := r.command(r.seats[0].conn, command{Type: "ping", At: &at}); msg != "" {
		t.Fatal(msg)
	}
	if r.dirty || len(r.commandReports) != 0 || len(r.rosters) != 0 || len(r.manualRevisions) != 0 || !bytes.Equal(before, snapshotData()) {
		t.Fatal("Signal affected reports, state, roster or snapshot")
	}
	if err := r.save(); err != nil {
		t.Fatal(err)
	}
	saved, err := loadSnapshot(r.path(), r.code)
	if err != nil {
		t.Fatal(err)
	}
	if !saved.Seats[0].lastPing.IsZero() {
		t.Fatal("Signal timestamp persisted")
	}
	r.seats = saved.Seats
	r.state = saved.State
	r.seats[0].conn = &client{out: make(chan packet, 8)}
	r.seats[1].conn = &client{out: make(chan packet, 8)}
	if _, msg := r.command(r.seats[0].conn, command{Type: "ping", At: &at}); msg != "" {
		t.Fatal(msg)
	}
}

func TestTeamPingConcurrent(t *testing.T) {
	r := pingTestRoom(t)
	start := make(chan struct{})
	result := make(chan string, 12)
	for at := range 12 {
		go func() {
			<-start
			_, msg := r.command(r.seats[0].conn, command{Type: "ping", At: &at})
			result <- msg
		}()
	}
	close(start)
	successes := 0
	for range 12 {
		switch msg := <-result; msg {
		case "":
			successes++
		case "too many requests":
		default:
			t.Fatal(msg)
		}
	}
	if successes != 1 || len(r.seats[0].conn.out) != 1 || len(r.seats[1].conn.out) != 1 || len(r.seats[2].conn.out) != 0 || len(r.seats[3].conn.out) != 1 {
		t.Fatal("Simultaneous requests bypassed cooldown or faction isolation")
	}
}
