package server_test

import (
	"encoding/json"
	"fmt"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"wargame/internal/engine"
)

type rosterFrame struct {
	Type      string
	State     *engine.State
	Revisions struct {
		ArmyIdentities map[int]uint64
		Armies         map[int]uint64
		Units          map[string]uint64
	} `json:"rosterRevisions"`
}

func readRoster(t *testing.T, p playerConn) rosterFrame {
	t.Helper()
	var f rosterFrame
	if err := p.SetReadDeadline(time.Now().Add(5 * time.Second)); err != nil {
		t.Fatal(err)
	}
	if err := p.ReadJSON(&f); err != nil || f.Type != "state" || f.State == nil || f.Revisions.ArmyIdentities == nil || f.Revisions.Armies == nil || f.Revisions.Units == nil {
		t.Fatalf("Missing roster: %v", err)
	}
	return f
}

func sendRoster(t *testing.T, p playerConn, cmd request, peers ...playerConn) rosterFrame {
	t.Helper()
	p.send(cmd)
	f := readRoster(t, p)
	if id, _ := cmd["requestId"].(int); id != 0 {
		p.receipt(id, "")
	}
	for _, peer := range peers {
		if !reflect.DeepEqual(f, readRoster(t, peer)) {
			t.Fatal("Team roster frames diverged")
		}
	}
	return f
}

func rosterRequest(f rosterFrame, id int, ids ...string) request {
	guard := request{"army": f.Revisions.Armies[8]}
	cmd := request{"type": "army", "action": "disband", "armyId": 8, "expectedRoster": guard, "requestId": id}
	if len(ids) > 0 {
		versions := make([]uint64, len(ids))
		for i, unit := range ids {
			versions[i] = f.Revisions.Units[unit]
		}
		cmd["action"] = "assign"
		cmd["unitIds"] = ids
		guard["units"] = versions
	}
	return cmd
}

func checkRosterRefusal(t *testing.T, host, ally playerConn, cmd request, before rosterFrame) {
	t.Helper()
	host.send(cmd)
	host.receipt(cmd["requestId"].(int), "Plan changed")
	if !reflect.DeepEqual(before, sendRoster(t, host, request{"type": "speed", "speed": 0}, ally)) {
		t.Fatal("Rejected operation changed state or revision")
	}
}

func rosterOrder(id string, target int) request {
	return request{"type": "order", "unitId": id, "target": target, "requestId": target + 1}
}

func rosterArmy(n int, action string, ids ...string) request {
	cmd := request{"type": "army", "armyId": n, "action": action}
	if len(ids) > 0 {
		cmd["unitIds"] = ids
	}
	return cmd
}

func TestRosterGuardAssign(t *testing.T) {
	for _, which := range []string{"free", "cross", "owner", "repeat", "away-back", "unrelated", "no-conflict"} {
		t.Run(which, func(t *testing.T) {
			host, ally, _ := armyGuardFixture(t)
			issue := func(cmd request) rosterFrame { return sendRoster(t, ally, cmd, host) }
			issue(request{"type": "army", "armyId": 8, "action": "defend", "line": []int{17, 18, 19}})
			if which == "cross" || which == "owner" || which == "no-conflict" {
				issue(rosterArmy(5, "form", "b3"))
			}
			before := issue(rosterOrder("b3", 17))
			cmd := rosterRequest(before, 40, "b3")
			now := before
			switch which {
			case "free", "cross":
				now = issue(rosterOrder("b3", 24))
			case "repeat":
				now = issue(rosterOrder("b3", 17))
			case "owner":
				now = issue(rosterArmy(4, "form", "b3"))
			case "away-back":
				issue(rosterArmy(4, "form", "b3"))
				now = issue(rosterArmy(4, "remove", "b3"))
			case "unrelated":
				now = issue(rosterOrder("b", 1))
			}
			if which != "unrelated" && which != "no-conflict" {
				checkRosterRefusal(t, host, ally, cmd, now)
				cmd = rosterRequest(now, 41, "b3")
			}
			after := sendRoster(t, host, cmd, ally)
			if !slices.Contains(armyAt(t, after.State, "blue", 8).Members, "b3") {
				t.Fatal("Confirmed assignment failed")
			}
		})
	}
}

func TestRosterGuardDisband(t *testing.T) {
	for _, which := range []string{"add", "remove", "recreate", "rejoin", "manual"} {
		t.Run(which, func(t *testing.T) {
			host, ally, _ := armyGuardFixture(t)
			issue := func(cmd request) rosterFrame { return sendRoster(t, ally, cmd, host) }
			issue(request{"type": "army", "armyId": 8, "action": "defend", "line": []int{17, 18, 19}})
			old := issue(rosterOrder("b", 1))
			cmd := rosterRequest(old, 10)
			var now rosterFrame
			switch which {
			case "add":
				now = issue(rosterArmy(8, "assign", "b3"))
			case "remove":
				now = issue(rosterArmy(8, "remove", "b2"))
			case "recreate":
				issue(rosterArmy(8, "disband"))
				now = issue(rosterArmy(8, "form", "b", "b2"))
			case "rejoin":
				issue(rosterArmy(8, "remove", "b2"))
				now = issue(rosterArmy(8, "join-free", "b2"))
			case "manual":
				now = issue(rosterOrder("b", 2))
			}
			if which != "manual" {
				checkRosterRefusal(t, host, ally, cmd, now)
				cmd = rosterRequest(now, 11)
			}
			after := sendRoster(t, host, cmd, ally)
			if after.Revisions.Armies[8] != 0 || len(after.State.Armies) > 0 {
				t.Fatal("Army did not disband")
			}
			if which == "manual" && !slices.Equal(after.State.Units[0].Path, []int{1, 2}) {
				t.Fatal("Disband erased a manual route")
			}
		})
	}
}

func TestRosterGuardBatch(t *testing.T) {
	host, ally, _ := armyGuardFixture(t)
	issue := func(cmd request) rosterFrame { return sendRoster(t, ally, cmd, host) }
	issue(rosterArmy(8, "remove", "b"))
	issue(rosterArmy(8, "assign", "b3"))
	issue(rosterArmy(8, "remove", "b2"))
	issue(rosterOrder("b", 1))
	before := issue(rosterOrder("b2", 9))
	preview := ally.batchStops(9, 18)
	now := issue(batchCommit(10, preview.PreviewID))
	if now.Revisions.Units["b"] == before.Revisions.Units["b"] || now.Revisions.Units["b2"] == before.Revisions.Units["b2"] {
		t.Fatal("Batch did not update selected unit revisions")
	}
	checkRosterRefusal(t, host, ally, rosterRequest(before, 20, "b", "b2"), now)
	changed := issue(rosterOrder("b2", 10))
	checkRosterRefusal(t, host, ally, rosterRequest(now, 21, "b", "b2"), changed)
	sendRoster(t, host, rosterRequest(changed, 22, "b", "b2"), ally)
}

func TestRosterGuardStrict(t *testing.T) {
	host, ally, _ := armyGuardFixture(t)
	f := sendRoster(t, host, request{"type": "speed", "speed": 0}, ally)
	a, v := f.Revisions.Armies[8], f.Revisions.Units["b3"]
	for i, bad := range []any{nil, 1, request{}, request{"army": a}, request{"army": nil, "units": []uint64{v}},
		request{"army": a, "units": []any{nil}}, request{"army": 0, "units": []uint64{v}}, request{"army": a, "units": []uint64{v, v}},
		request{"army": a, "units": []int{0}}, request{"army": a, "units": []string{"1"}}, request{"army": a, "units": []uint64{v}, "extra": true},
	} {
		cmd := rosterRequest(f, 10+i, "b3")
		cmd["expectedRoster"] = bad
		host.send(cmd)
		host.receipt(10+i, "Invalid army order")
	}
	for i, bad := range []request{{"side": "red"}, {"unitIds": nil}, {"action": "form"}, {"armyId": 0}, {"expectedRoster": request{"army": a, "units": []uint64{v}}}} {
		cmd := rosterRequest(f, 30+i)
		for k, v := range bad {
			cmd[k] = v
		}
		ally.send(cmd)
		ally.receipt(30+i, "Invalid army order")
	}
	raw := fmt.Sprintf(`{"type":"army","action":"disband","armyId":8,"expectedRoster":{"army":1,"army":%d},"requestId":40}`, a)
	if err := ally.WriteMessage(websocket.TextMessage, []byte(raw)); err != nil {
		t.Fatal(err)
	}
	ally.receipt(40, "Invalid army order")
	if !reflect.DeepEqual(f, sendRoster(t, host, request{"type": "speed", "speed": 0}, ally)) {
		t.Fatal("Invalid request mutated state")
	}
}

func TestRosterGuardPrivate(t *testing.T) {
	game := startGame(t, t.TempDir())
	host, red := game.connect(t), game.connect(t)
	w, _ := host.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": armyScenario()})
	red.enter(request{"type": "join", "name": "乙", "side": "red", "code": w.Code})
	host.next()
	blue := sendRoster(t, host, rosterArmy(8, "form", "b"))
	other := sendRoster(t, red, rosterArmy(8, "form", "r"))
	if blue.Revisions.Units["r"] != 0 || other.Revisions.Units["b"] != 0 || blue.Revisions.Armies[8] == other.Revisions.Armies[8] {
		t.Fatal("Roster privacy failure")
	}
	red.send(rosterRequest(blue, 1))
	red.receipt(1, "Plan changed")
	sendRoster(t, red, rosterRequest(other, 2))
	sendRoster(t, host, rosterRequest(blue, 3))
}

func TestRosterGuardLong(t *testing.T) {
	const w, h = 96, 64
	m := engine.Scenario{Name: "长编号", Width: w, Height: h, Cells: make([]engine.Cell, w*h)}
	for i := range m.Cells {
		m.Cells[i].Terrain = "plain"
	}
	m.Cells[100].Objective = true
	ids := make([]string, 63)
	for i := range ids {
		ids[i] = fmt.Sprintf("%s%02d", strings.Repeat("b", 46), i)
		m.Units = append(m.Units, engine.Unit{ID: ids[i], Name: "步兵", Side: "blue", Kind: "infantry", At: w*(h-1) + i, HP: 100, Morale: 100, Supply: 100})
	}
	m.Units = append(m.Units, customScenario().Units[1])
	game := startGame(t, t.TempDir())
	host, _ := game.measured(t, true)
	host.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": m})
	before := sendRoster(t, host, rosterArmy(8, "form", ids[0]))
	cmd := rosterRequest(before, 1, ids[1:]...)
	data, err := json.Marshal(cmd)
	if err != nil || len(data) <= 4096 {
		t.Fatalf("Expected a long command, got %d", len(data))
	}
	got := sendRoster(t, host, cmd)
	if len(armyAt(t, got.State, "blue", 8).Members) != 63 {
		t.Fatal("Long assignment truncated")
	}
	t.Logf("Assignment length: %d bytes", len(data))
}

// 两席拿同一个未编组单位，先写入者生效，后到的报文不能将其再次转走。
func TestRosterGuardConcurrent(t *testing.T) {
	host, ally, _ := armyGuardFixture(t)
	f := sendRoster(t, host, rosterArmy(5, "form", "b2"), ally)
	start := make(chan struct{})
	sent := make(chan error, 2)
	for i, p := range []playerConn{host, ally} {
		cmd := rosterRequest(f, 50, "b3")
		if i == 1 {
			cmd["armyId"] = 5
			cmd["expectedRoster"].(request)["army"] = f.Revisions.Armies[5]
		}
		go func() { <-start; sent <- p.WriteJSON(cmd) }()
	}
	close(start)
	for range 2 {
		if err := <-sent; err != nil {
			t.Fatal(err)
		}
	}
	now := readRoster(t, host)
	if !reflect.DeepEqual(now, readRoster(t, ally)) {
		t.Fatal("Teams saw different roster changes")
	}
	winner, loser := host, ally
	in8 := slices.Contains(armyAt(t, now.State, "blue", 8).Members, "b3")
	in5 := slices.Contains(armyAt(t, now.State, "blue", 5).Members, "b3")
	if in8 == in5 {
		t.Fatal("Expected exactly one owner")
	}
	if in5 {
		winner, loser = ally, host
	}
	winner.receipt(50, "")
	loser.receipt(50, "Plan changed")
}

// 只移动、不改令，之前看到的编入请求仍可执行。
func TestRosterGuardMovement(t *testing.T) {
	host, ally, _ := armyGuardFixture(t)
	f := sendRoster(t, host, rosterOrder("b3", 17), ally)
	cmd := rosterRequest(f, 50, "b3")
	sendRoster(t, host, request{"type": "speed", "speed": 8}, ally)
	tick := readRoster(t, host)
	if !reflect.DeepEqual(tick, readRoster(t, ally)) || !reflect.DeepEqual(f.Revisions, tick.Revisions) {
		t.Fatal("Normal movement changed roster versions")
	}
	if !slices.ContainsFunc(tick.State.Units, func(u engine.Unit) bool { return u.ID == "b3" && u.Progress > 0 }) {
		t.Fatal("Expected movement")
	}
	sendRoster(t, host, request{"type": "speed", "speed": 0}, ally)
	sendRoster(t, host, cmd, ally)
}
