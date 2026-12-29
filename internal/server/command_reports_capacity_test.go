package server

import (
	"bytes"
	"fmt"
	"os"
	"reflect"
	"slices"
	"sync"
	"testing"
	"time"

	"wargame/internal/engine"
)

func TestCommandReportsCapacity(t *testing.T) {
	m := engine.Scenario{Name: "容量核对", Width: 8, Height: 6, Cells: make([]engine.Cell, 48)}
	for i := range m.Cells {
		m.Cells[i].Terrain = "plain"
	}
	m.Cells[20].Objective = true
	for i, side := range []string{"blue", "red"} {
		m.Units = append(m.Units, engine.Unit{ID: side, Side: side, Name: side, At: i * 47, Kind: "infantry", HP: 100, Morale: 100, Supply: 100})
	}
	r := &room{dir: t.TempDir(), code: "ABC234", state: engine.New(m), hostID: "a", lastActive: time.Now().UTC()}
	r.state.Minute = 33
	r.state.Events = nil
	for i := range 64 {
		r.state.Events = append(r.state.Events, engine.Event{Audience: "blue", Category: "combat", Minute: 30, Text: fmt.Sprintf("战斗记录%d", i)})
	}
	before := slices.Clone(r.state.Events)
	// 以同一张满额事件表对照原引擎。原地步兵布防会主动构筑工事，单独核实这一原有效果。
	t.Run("Entrenchment", func(t *testing.T) {
		original := engine.New(m)
		original.Minute = 33
		original.Events = slices.Clone(before)
		if err := original.CommandArmy("blue", engine.ArmyOrder{Action: "defend", ArmyID: 1, Line: []int{0}, UnitIDs: []string{"blue"}}); err != nil {
			t.Fatal(err)
		}
		a := &room{state: engine.New(m), seats: []seat{{Name: "甲", Side: "blue"}, {Name: "乙", Side: "blue"}}}
		for i := range a.seats {
			a.seats[i].conn = &client{out: make(chan packet, 4)}
		}
		a.state.Minute = 33
		a.state.Events = slices.Clone(before)
		zero := 0
		if _, msg := a.command(a.seats[0].conn, command{Type: "army", Action: "defend", ArmyID: 1, Line: []*int{&zero}, UnitIDs: []string{"blue"}}); msg != "" {
			t.Fatal(msg)
		}
		if !reflect.DeepEqual(original.Events, a.state.Events) || len(a.commandReports["blue"]) != 1 {
			t.Fatal("Different event history after automatic entrenchment")
		}
		t.Logf("Engine control and room events match: %d, final engine event %s", len(original.Events), original.Events[len(original.Events)-1].Text)
	})
	for _, id := range []string{"a", "b"} {
		r.seats = append(r.seats, seat{ID: id, Digest: digest(id), Side: "blue", Name: "席位" + id, conn: &client{out: make(chan packet, 140)}})
	}
	at := 0
	req := command{Type: "army", Action: "attack", ArmyID: 1, Line: []*int{&at}, UnitIDs: []string{"blue"}}
	if _, msg := r.command(r.seats[0].conn, req); msg != "" {
		t.Fatal(msg)
	}
	req.UnitIDs = nil
	var group sync.WaitGroup
	for _, p := range r.seats {
		group.Go(func() {
			for range 64 {
				if _, msg := r.command(p.conn, req); msg != "" {
					t.Error(msg)
					return
				}
			}
		})
	}
	group.Wait()
	if !slices.Equal(before, r.state.Events) {
		t.Fatal("Command evicted combat events")
	}
	view := r.commandView("blue")
	if len(view.Events) != 64 || len(view.CommandReports) != 12 || len(r.commandView("red").CommandReports) != 0 {
		t.Fatal("Unexpected report capacity")
	}
	for _, e := range view.CommandReports {
		if e.Minute != 33 || e.At != 0 {
			t.Fatal("Incorrect game time or location")
		}
	}
	for _, p := range r.seats {
		if len(p.conn.out) != 129 {
			t.Fatal("Unexpected packet count")
		}
	}
	// 下一分钟改变落点，在窗口末端识别新记录。
	r.state.Minute++
	one := 1
	req.Line = []*int{&one}
	if _, msg := r.command(r.seats[0].conn, req); msg != "" {
		t.Fatal(msg)
	}
	reports := r.commandView("blue").CommandReports
	if len(reports) != 12 || reports[0].Minute != 33 || reports[11].Minute != 34 || reports[11].At != 1 {
		t.Fatal("Incorrect report order")
	}
	if err := r.save(); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(r.path())
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(data, []byte("commandReports")) || bytes.Contains(data, []byte("指挥官")) {
		t.Fatal("Transient commands persisted")
	}
	s, err := New(r.dir)
	if err != nil {
		t.Fatal(err)
	}
	s.Close()
	restored := s.rooms[r.code].commandView("blue")
	if len(restored.CommandReports) != 0 || len(restored.Events) != 64 {
		t.Fatal("Invalid restored history")
	}
}
