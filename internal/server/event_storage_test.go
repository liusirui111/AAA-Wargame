package server

import (
	"encoding/json"
	"os"
	"reflect"
	"testing"
	"time"

	"wargame/internal/engine"
)

// 只在指定隔离目录生成临时房间，真实保存与重载后直接检查发给两方的原始消息。
func TestEventStorage13(t *testing.T) {
	dir := t.TempDir()
	m := engine.Scenario{Name: "射击演习", Width: 8, Height: 6, Cells: make([]engine.Cell, 48)}
	for i := range m.Cells {
		m.Cells[i].Terrain = "plain"
	}
	m.Cells[27].Objective = true
	for i, side := range []string{"blue", "red"} {
		m.Units = append(m.Units, engine.Unit{ID: "own_" + side, Side: side, Kind: "infantry", At: 18 + i, Name: "同名旅", HP: 100, Morale: 100, Supply: 100})
	}
	if err := engine.Validate(m); err != nil {
		t.Fatal(err)
	}
	r := &room{dir: dir, code: "ABC234", hostID: "a", lastActive: time.Now().UTC(), seats: []seat{
		{ID: "a", Name: "甲", Side: "blue", Digest: digest("test-a")},
		{ID: "b", Name: "乙", Side: "red", Digest: digest("test-b")},
	}}
	defer func() {
		if err := os.Remove(r.path()); err != nil {
			t.Error(err)
		}
	}()
	for _, mode := range []string{"live", "terminal", "legacy"} {
		r.state = engine.New(m)
		if mode == "terminal" {
			r.state.Units[0].HP, r.state.Units[1].HP = 1, 1
		}
		for range 5 {
			r.state.Step("")
		}
		if mode == "legacy" {
			for i := range r.state.Events {
				r.state.Events[i].UnitID = ""
			}
		}
		if err := r.save(); err != nil {
			t.Fatal(err)
		}
		for restart := 1; restart <= 2; restart++ {
			s, err := New(dir)
			if err != nil {
				t.Fatal(err)
			}
			s.Close()
			loaded := s.rooms[r.code]
			if loaded == nil || !reflect.DeepEqual(loaded.state.Events, r.state.Events) {
				t.Fatal("Changed private history")
			}
			for i := range loaded.seats {
				loaded.seats[i].conn = &client{out: make(chan packet, 2)}
			}
			loaded.broadcast()
			for _, p := range loaded.seats {
				if len(p.conn.out) != 1 {
					t.Fatal("Missing view")
				}
				var payload struct {
					State struct{ Events []map[string]json.RawMessage }
				}
				if err := json.Unmarshal((<-p.conn.out).data, &payload); err != nil {
					t.Fatal(err)
				}
				details := 0
				for _, e := range payload.State.Events {
					if e["audience"] != nil {
						t.Fatal("Leaked audience")
					}
					if e["calc"] == nil || mode == "legacy" {
						if e["unitId"] != nil {
							t.Fatal("Unexpected unit identifier")
						}
						continue
					}
					if string(e["unitId"]) != `"own_`+p.Side+`"` {
						t.Fatal("Missing or foreign ID")
					}
					details++
				}
				if mode != "legacy" && details != 2 {
					t.Fatal("Missing combat details")
				}
			}
			if err := loaded.save(); err != nil {
				t.Fatal(err)
			}
		}
	}
	for i, e := range r.state.Events {
		if e.Audience == "blue" && e.Calc != "" {
			r.state.Events[i].UnitID = "own_red"
			break
		}
	}
	if err := r.save(); err != nil {
		t.Fatal(err)
	}
	if _, err := loadSnapshot(r.path(), r.code); err == nil {
		t.Fatal("Accepted cross-faction storage record")
	}
}
