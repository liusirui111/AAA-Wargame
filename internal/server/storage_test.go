package server

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"wargame/internal/engine"
)

// 在独立临时目录控制时间戳，直接验证维护和启动两条清理路径。
func storedRoom(t *testing.T) *room {
	t.Helper()
	r := &room{dir: t.TempDir(), code: "ABC234", hostID: "p1",
		seats: []seat{{ID: "p1", Name: "甲", Side: "blue", Digest: digest("test-ticket")}},
		state: engine.New(engine.DefaultScenario()), lastActive: time.Now().UTC()}
	if err := r.save(); err != nil {
		t.Fatal(err)
	}
	return r
}

func TestStoredRoomExpiry(t *testing.T) {
	for _, startup := range []bool{false, true} {
		r := storedRoom(t)
		r.lastActive = time.Now().Add(-retention + time.Hour)
		r.dirty = true
		if r.maintain() || r.dirty {
			t.Fatal("unexpected early expiry or missing periodic save")
		}
		r.lastActive = time.Now().Add(-retention)
		directory := &Server{rooms: map[string]*room{r.code: r}}
		if _, msg := directory.enter(nil, hello{Type: "resume", Code: r.code, Token: "test-ticket"}); msg != "room not found" {
			t.Fatal("expired seat restored before cleanup")
		}
		if err := r.save(); err != nil {
			t.Fatal(err)
		}
		if startup {
			s, err := New(r.dir)
			if err != nil {
				t.Fatal(err)
			}
			s.Close()
			if len(s.rooms) > 0 {
				t.Fatal("expired room loaded")
			}
		} else if !r.maintain() || !r.removed {
			t.Fatal("expired room retained")
		}
		if _, err := os.Stat(r.path()); !errors.Is(err, os.ErrNotExist) {
			t.Fatalf("expired file retained: %v", err)
		}
	}
}

// 在所有格写入需要转义的长地名，给每支部队保存一条互不回环的长路线。
func TestMaximumMapStorage(t *testing.T) {
	const w, h = 96, 64
	m := engine.Scenario{Name: "全幅演习", Width: w, Height: h, Cells: make([]engine.Cell, w*h)}
	order := make([]int, 0, w*h)
	for row := range h {
		for col := range w {
			x := col
			if row%2 == 1 {
				x = w - 1 - col
			}
			at := row*w + x
			order = append(order, at)
			m.Cells[at] = engine.Cell{Terrain: "town", Name: strings.Repeat("&", 20), Road: true, Objective: true, Owner: "blue"}
		}
	}
	for i := range 64 {
		side := "blue"
		if i >= 32 {
			side = "red"
		}
		m.Cells[i].Owner = side
		m.Units = append(m.Units, engine.Unit{ID: fmt.Sprintf("u%d", i), Side: side, Kind: "infantry", Name: "步兵", At: i, HP: 100, Morale: 100, Supply: 100})
	}
	if err := engine.Validate(m); err != nil {
		t.Fatal(err)
	}
	helloData, err := json.Marshal(map[string]any{"type": "create", "name": "甲", "side": "blue", "scenario": m})
	if err != nil || len(helloData) <= 1<<20 || len(helloData) > helloLimit {
		t.Fatalf("unexpected large map size: %d, %v", len(helloData), err)
	}
	r := storedRoom(t)
	r.state = engine.New(m)
	for i := range r.state.Units {
		r.state.Units[i].Path = order[i+1:]
	}
	if err := r.save(); err != nil {
		t.Fatal(err)
	}
	file, err := os.Stat(r.path())
	if err != nil {
		t.Fatal(err)
	}
	if file.Size() <= 2<<20 || file.Size() > maxSaveSize {
		t.Fatalf("unexpected large save size: %d", file.Size())
	}
	t.Logf("96x64 with 64 units: create=%d bytes, save=%d bytes", len(helloData), file.Size())
	saved, err := loadSnapshot(r.path(), r.code)
	if err != nil {
		t.Fatal(err)
	}
	if len(saved.State.Units) != 64 || len(saved.State.Units[0].Path) != w*h-1 || len(saved.State.Units[63].Path) != w*h-64 {
		t.Fatal("truncated unit routes")
	}
}

func TestSavedStateValidation(t *testing.T) {
	r := storedRoom(t)
	data, err := os.ReadFile(r.path())
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(data, []byte("test-ticket")) {
		t.Fatal("plain ticket persisted")
	}
	for _, mutate := range []func(*snapshot){
		func(s *snapshot) { s.Version = snapshotVersion + 1 },
		func(s *snapshot) { s.HostID = "missing" },
		func(s *snapshot) { s.Seats = append(s.Seats, s.Seats[0]) },
		func(s *snapshot) { s.State.Minute = -1 },
		func(s *snapshot) {
			s.State.Armies = []engine.Army{{Side: "blue", ID: 1, Mode: "idle", Members: []string{"missing-army-member"}}}
		},
	} {
		var broken snapshot
		if err := json.Unmarshal(data, &broken); err != nil {
			t.Fatal(err)
		}
		mutate(&broken)
		invalid, err := json.Marshal(broken)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(r.path(), invalid, 0600); err != nil {
			t.Fatal(err)
		}
		if server, err := New(r.dir); err == nil {
			server.Close()
			t.Fatal("invalid save accepted")
		}
	}
}

func TestLegacyReportsAndSideHistory(t *testing.T) {
	r := storedRoom(t)
	r.state.Intel = nil
	r.state.Events = []engine.Event{{Text: "旧战报含敌方位置"}}
	legacy, err := json.Marshal(map[string]any{
		"state": r.state, "code": r.code, "seats": r.seats, "lastActive": r.lastActive, "hostId": r.hostID, "solo": false,
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(r.path(), legacy, 0600); err != nil {
		t.Fatal(err)
	}
	reload := func() *room {
		s := &Server{dir: r.dir, rooms: make(map[string]*room)}
		if err := s.loadRooms(); err != nil {
			t.Fatal(err)
		}
		got := s.rooms[r.code]
		if got == nil || got.state.Intel["blue"] == nil || got.state.Intel["red"] == nil {
			t.Fatal("missing restored intelligence")
		}
		return got
	}
	current := reload()
	if len(current.state.Events) != 1 || current.state.Events[0].Audience != "private" || current.state.Events[0].Text != "旧战报含敌方位置" {
		t.Fatal("legacy history was discarded or made public")
	}
	current.state.Events = append(current.state.Events,
		engine.Event{Text: "公开公告"},
		engine.Event{Audience: "blue", Text: "蓝方单独战报"},
		engine.Event{Audience: "red", Text: "红方单独战报"},
	)
	if err := current.save(); err != nil {
		t.Fatal(err)
	}
	current = reload()
	if len(current.state.Events) != 4 || current.state.Events[0].Audience != "private" {
		t.Fatal("history lost on second load")
	}
	blue := &client{out: make(chan packet, 8)}
	red := &client{out: make(chan packet, 8)}
	if msg := current.admit(blue, hello{Type: "resume", Token: "test-ticket", Side: "red"}); msg != "" {
		t.Fatal(msg)
	}
	if msg := current.admit(red, hello{Type: "join", Side: "red", Name: "乙"}); msg != "" {
		t.Fatal(msg)
	}
	checkReports := func(c *client, expected string) {
		t.Helper()
		found := false
		for len(c.out) > 0 {
			var msg struct {
				Type  string
				State *engine.State
			}
			if err := json.Unmarshal((<-c.out).data, &msg); err != nil {
				t.Fatal(err)
			}
			if msg.Type == "welcome" {
				continue
			}
			if msg.Type != "state" || msg.State == nil || msg.State.Intel != nil || len(msg.State.Events) != 2 ||
				msg.State.Events[0].Text != "公开公告" || msg.State.Events[1].Text != expected || msg.State.Events[1].Audience != "" {
				t.Fatal("incorrect report audience after restart")
			}
			found = true
		}
		if !found {
			t.Fatal("missing state")
		}
	}
	checkReports(blue, "蓝方单独战报")
	checkReports(red, "红方单独战报")
	// 终局开放地图，旧存档及对方私有战报仍然不公开。
	current.state.Winner = "blue"
	current.broadcast()
	checkReports(blue, "蓝方单独战报")
	checkReports(red, "红方单独战报")
}

func TestTickSpeeds(t *testing.T) {
	if tickInterval != time.Second {
		t.Fatal("incorrect game clock interval")
	}
	r := storedRoom(t)
	host := &client{out: make(chan packet, 16)}
	r.seats[0].conn = host
	for speed := 0; speed <= 32; speed++ {
		// 每档从相同剧本开始，避免前一档积累的占领时间触发终局。
		r.state = engine.New(engine.DefaultScenario())
		start := r.state.Minute
		if _, msg := r.command(host, command{Type: "speed", Speed: &speed}); msg != "" {
			t.Fatal(msg)
		}
		if r.speed != speed || r.state.Minute != start || len(host.out) != 1 {
			t.Fatalf("unexpected clock or broadcast on setting speed %d", speed)
		}
		<-host.out
		r.step()
		if r.state.Minute != start+speed || len(host.out) != min(speed, 1) {
			t.Fatalf("invalid tick at speed %d", speed)
		}
		if speed > 0 {
			<-host.out
		}
	}
}

func TestSpeedChangeAndPause(t *testing.T) {
	r := storedRoom(t)
	host := &client{out: make(chan packet, 16)}
	r.seats[0].conn = host
	for _, tc := range []struct {
		speed, active, minute int
		err                   string
	}{
		{3, 3, 3, ""},
		{33, 3, 6, "invalid speed"},
		{17, 17, 23, ""},
		{-1, 17, 40, "invalid speed"},
		{0, 0, 40, ""},
		{32, 32, 72, ""},
	} {
		before := len(host.out)
		if _, msg := r.command(host, command{Type: "speed", Speed: &tc.speed}); msg != tc.err || r.speed != tc.active {
			t.Fatalf("unexpected speed change for %d: %d %q", tc.speed, r.speed, msg)
		}
		if tc.err != "" && len(host.out) != before {
			t.Fatal("rejected speed produced a broadcast")
		}
		r.step()
		if r.state.Minute != tc.minute {
			t.Fatalf("expected minute %d, got %d", tc.minute, r.state.Minute)
		}
	}
}

func TestSharedFramesStayWithinTeam(t *testing.T) {
	r := storedRoom(t)
	r.seats = nil
	for i := range maxPlayers {
		side := "blue"
		if i >= 4 {
			side = "red"
		}
		r.seats = append(r.seats, seat{ID: fmt.Sprintf("p%d", i+1), Name: "甲", Side: side, conn: &client{out: make(chan packet, 4)}})
	}
	r.broadcast()
	var first, other packet
	for i, p := range r.seats {
		if len(p.conn.out) != 1 {
			t.Fatal("missing initial frame")
		}
		got := <-p.conn.out
		if got.prepared == nil {
			t.Fatal("expected a shared frame")
		}
		if i == 0 {
			first = got
		}
		if i == 4 {
			other = got
		}
		if p.Side == "blue" && got.prepared != first.prepared || p.Side == "red" && got.prepared != other.prepared {
			t.Fatal("duplicate frame inside one team")
		}
	}
	if first.prepared == other.prepared {
		t.Fatal("frame reused across teams")
	}
	r.sendViews("blue")
	for i, p := range r.seats {
		if i < 4 {
			if len(p.conn.out) != 1 || (<-p.conn.out).prepared == first.prepared {
				t.Fatal("outdated frame")
			}
		} else if len(p.conn.out) != 0 {
			t.Fatal("unmodified side got an update")
		}
	}
}

func TestStorageFailureRollback(t *testing.T) {
	r := storedRoom(t)
	conn := &client{out: make(chan packet, 16)}
	r.seats[0].conn = conn
	r.speed = 2
	r.seats = append(r.seats, seat{ID: "p2", Name: "乙", Side: "red", Digest: digest("guest")})
	if err := r.save(); err != nil {
		t.Fatal(err)
	}
	original := r.dir
	r.dir = filepath.Join(original, "missing")
	guest := &client{out: make(chan packet, 16)}
	if msg := r.admit(guest, hello{Type: "join", Name: "丙", Side: "red"}); msg != "storage error" || len(r.seats) != 2 || len(guest.out) != 0 {
		t.Fatal("failed join changed membership")
	}
	if msg := r.admit(guest, hello{Type: "resume", Token: "test-ticket"}); msg != "storage error" || r.seats[0].conn != conn {
		t.Fatal("failed resume replaced active connection")
	}
	if msg := r.leave(0); msg != "storage error" || len(r.seats) != 2 || r.hostID != "p1" || r.speed != 2 {
		t.Fatal("failed leave changed host")
	}
	r.step()
	r.maintain()
	if r.speed != 0 || !r.dirty {
		t.Fatal("failed save did not pause and retain progress")
	}
	r.dir = original
	previous, err := loadSnapshot(r.path(), r.code)
	if err != nil || previous.State.Minute != 0 {
		t.Fatal("previous save lost")
	}
	r.maintain()
	saved, err := loadSnapshot(r.path(), r.code)
	if err != nil || saved.State.Minute != 2 || r.dirty {
		t.Fatal("progress not saved after recovery")
	}
	files, err := os.ReadDir(r.dir)
	if err != nil || len(files) != 1 {
		t.Fatal("unexpected temporary files")
	}
}

func TestVictoryStopsAndPersists(t *testing.T) {
	r := storedRoom(t)
	scenario := engine.DefaultScenario()
	for i, c := range scenario.Cells {
		if c.Objective {
			scenario.Cells[i].Owner = "blue"
		}
	}
	r.state = engine.New(scenario)
	for _, side := range []string{"blue", "red"} {
		for _, unit := range r.state.Units {
			if unit.Side == side {
				if err := r.state.CommandArmy(side, engine.ArmyOrder{Action: "defend", ArmyID: 1, UnitIDs: []string{unit.ID}, Line: []int{unit.At}}); err != nil {
					t.Fatal(err)
				}
				break
			}
		}
	}
	r.state.HoldMinutes = 119
	r.state.Minute = 119
	r.speed = 4
	host := &client{out: make(chan packet, 16)}
	r.seats[0].conn = host
	guest := &client{out: make(chan packet, 16)}
	r.seats = append(r.seats, seat{ID: "p2", Name: "乙", Side: "red", Digest: digest("red-ticket"), conn: guest})
	r.step()
	if r.state.Winner != "blue" || r.speed != 0 || r.state.Minute != 120 {
		t.Fatal("game advanced after victory")
	}
	if _, msg := r.command(host, command{Type: "speed"}); msg != "game over" {
		t.Fatal("winner still accepts commands")
	}
	saved, err := loadSnapshot(r.path(), r.code)
	if err != nil || saved.State.Winner != "blue" || len(saved.State.Armies) != 2 {
		t.Fatalf("final state not saved: %v", err)
	}
	for _, p := range r.seats {
		if len(p.conn.out) != 1 {
			t.Fatal("missing end-game state")
		}
		var msg struct{ State engine.State }
		if err := json.Unmarshal((<-p.conn.out).data, &msg); err != nil {
			t.Fatal(err)
		}
		if len(msg.State.Armies) != 1 || msg.State.Armies[0].Side != p.Side || len(msg.State.Units) != len(saved.State.Units) {
			t.Fatal("end-game army information crossed sides")
		}
	}
}

func TestRoomAndRateLimits(t *testing.T) {
	s, err := New(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	s.mu.Lock()
	for len(s.rooms) < 128 {
		code := makeCode()
		s.rooms[code] = &room{code: code, dir: s.dir, lastActive: time.Now()}
	}
	s.mu.Unlock()
	if _, msg := s.create(nil, hello{Type: "create", Name: "甲", Side: "blue"}); msg != "server busy" {
		t.Fatal("room limit ignored")
	}
	limit := newBucket(2, 1)
	now := limit.last
	if !limit.take(now) || !limit.take(now) || limit.take(now) || !limit.take(now.Add(time.Second)) {
		t.Fatal("incorrect rate limit")
	}
}
