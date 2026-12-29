package server

import (
	"encoding/json"
	"reflect"
	"slices"
	"testing"

	"wargame/internal/engine"
)

// 两队平原步兵相向跨区，成员身份变化而各区人数完全不变。
func organizeRoom(t *testing.T, east bool) (*room, *client, *client, *client) {
	t.Helper()
	m := engine.Scenario{Name: "分区", Width: 12, Height: 9, Cells: make([]engine.Cell, 108)}
	for i := range m.Cells {
		m.Cells[i].Terrain = "plain"
	}
	m.Cells[0] = engine.Cell{Terrain: "town", Objective: true, Owner: "blue"}
	m.Cells[107] = engine.Cell{Terrain: "town", Objective: true, Owner: "red"}
	second := 64
	if east {
		m.Theater = "east"
		second = 44
	}
	for i, at := range []int{27, second, 107} {
		id := []string{"a", "b", "r"}[i]
		side := "blue"
		if i == 2 {
			side = "red"
		}
		m.Units = append(m.Units, engine.Unit{ID: id, Side: side, Name: id, At: at, Kind: "infantry", HP: 100, Morale: 100, Supply: 100})
	}
	player := func() *client { return &client{out: make(chan packet, 16)} }
	host, ally, enemy := player(), player(), player()
	r := &room{hostID: "h", state: engine.New(m), seats: []seat{{ID: "h", Side: "blue", conn: host}, {ID: "a", Side: "blue", conn: ally}, {ID: "e", Side: "red", conn: enemy}}}
	r.rosterView("blue")
	r.rosterView("red")
	return r, host, ally, enemy
}

func organizePreview(first, second string) command {
	groups, _ := json.Marshal([][]string{{first}, {second}, {}})
	return command{Type: "army", Action: "organize", ExpectedSectors: groups, RequestID: 19}
}

func organizeMarch(t *testing.T, r *room, c *client, east bool) {
	t.Helper()
	goals := []int{28, 63}
	if east {
		goals = []int{39, 32}
	}
	for i, target := range goals {
		if _, msg := r.command(c, command{Type: "order", UnitID: r.state.Units[i].ID, Target: &target, RequestID: requestID(i + 1)}); msg != "" {
			t.Fatal(msg)
		}
	}
	for range 23 {
		r.state.Step("")
	}
	if r.state.Units[0].At != 27 || r.state.Units[0].Progress != 23.0/24 {
		t.Fatal("Unexpected pre-crossing state")
	}
	r.speed = 1
}

func TestOrganizeGuardSwap(t *testing.T) {
	for _, east := range []bool{false, true} {
		r, h, a, e := organizeRoom(t, east)
		old := organizePreview("a", "b")
		organizeMarch(t, r, a, east)
		r.step()
		if r.state.Minute != 24 {
			t.Fatal("Expected one tick")
		}
		before, _ := json.Marshal(r.state)
		roster := r.rosters["blue"]
		deliveries := []int{len(h.out), len(a.out), len(e.out)}
		if _, msg := r.command(h, old); msg != "Sector changed" {
			t.Fatalf("Stale grouping accepted: east=%t, reply=%q", east, msg)
		}
		after, _ := json.Marshal(r.state)
		if !slices.Equal(before, after) || roster != r.rosters["blue"] || !slices.Equal(deliveries, []int{len(h.out), len(a.out), len(e.out)}) {
			t.Fatal("Rejected grouping changed game, revisions or broadcasts")
		}
		if _, msg := r.command(h, organizePreview("b", "a")); msg != "" {
			t.Fatal(msg)
		}
		if len(r.state.Armies) != 2 || !slices.Equal(r.state.Armies[0].Members, []string{"b"}) || !slices.Equal(r.state.Armies[1].Members, []string{"a"}) || len(e.out) != deliveries[2] {
			t.Fatal("Reconfirmed assignment or audience mismatch")
		}
	}
}

func TestOrganizeGuardConcurrentTick(t *testing.T) {
	// 锁先交给编组时只能按原名单成功，时钟先过界则整批拒绝。
	for i := range 24 {
		east := i%2 == 0
		r, h, a, _ := organizeRoom(t, east)
		organizeMarch(t, r, a, east)
		start := make(chan struct{})
		done := make(chan struct{})
		answer := make(chan string)
		go func() { <-start; r.step(); close(done) }()
		go func() { <-start; _, msg := r.command(h, organizePreview("a", "b")); answer <- msg }()
		close(start)
		msg := <-answer
		<-done
		if r.state.Minute != 24 || r.state.Units[0].At == 27 {
			t.Fatal("Expected a real crossing")
		}
		switch msg {
		case "":
			armies := r.state.Armies
			if len(armies) != 2 || !slices.Equal(armies[0].Members, []string{"a"}) || !slices.Equal(armies[1].Members, []string{"b"}) {
				t.Fatal("Accepted wrong groups")
			}
		case "Sector changed":
			if len(r.state.Armies) != 0 {
				t.Fatal("Partial stale grouping")
			}
		default:
			t.Fatal(msg)
		}
	}
}

func TestOrganizeGuardWithinSector(t *testing.T) {
	r, h, a, _ := organizeRoom(t, false)
	cmd := organizePreview("a", "b")
	target := 26
	if _, msg := r.command(a, command{Type: "order", UnitID: "a", Target: &target, RequestID: 1}); msg != "" {
		t.Fatal(msg)
	}
	point := 25
	if _, msg := r.command(a, command{Type: "tactic", Action: "waypoint", UnitID: "a", Target: &point, RequestID: 2}); msg != "" {
		t.Fatal(msg)
	}
	for range 25 {
		r.state.Step("")
	}
	if r.state.Units[0].At != 26 || r.state.Units[0].Progress == 0 {
		t.Fatal("Expected a move within one sector")
	}
	point = 24
	if _, msg := r.command(a, command{Type: "tactic", Action: "waypoint", UnitID: "a", Target: &point, RequestID: 3}); msg != "" {
		t.Fatal(msg)
	}
	before, _ := json.Marshal(r.state.Units)
	if _, msg := r.command(h, cmd); msg != "" {
		t.Fatal(msg)
	}
	after, _ := json.Marshal(r.state.Units)
	if !reflect.DeepEqual(before, after) || r.state.Armies[0].Mode != "idle" {
		t.Fatal("March, progress or waypoints overwritten")
	}
}
