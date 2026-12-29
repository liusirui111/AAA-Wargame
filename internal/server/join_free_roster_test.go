package server_test

import (
	"fmt"
	"reflect"
	"slices"
	"testing"

	"github.com/gorilla/websocket"
)

func guardedJoin(f rosterFrame, id, army int, unit string) request {
	cmd := joinFreeRequest(id, army, unit)
	cmd["expectedRoster"] = request{"army": f.Revisions.ArmyIdentities[army], "units": []uint64{f.Revisions.Units[unit]}}
	return cmd
}

func joinRosterFixture(t *testing.T) (playerConn, playerConn, rosterFrame) {
	t.Helper()
	g := startGame(t, t.TempDir())
	h, a := g.connect(t), g.connect(t)
	w, _ := h.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": armyScenario()})
	a.enter(request{"type": "join", "name": "乙", "side": "blue", "code": w.Code})
	h.next()
	sendRoster(t, h, request{"type": "army", "action": "defend", "armyId": 1, "unitIds": []string{"b"}, "line": []int{2, 3}}, a)
	sendRoster(t, h, rosterOrder("b3", 17), a)
	return h, a, sendRoster(t, h, request{"type": "tactic", "unitId": "b3", "action": "waypoint", "target": 18, "requestId": 19}, a)
}

func checkJoinMarch(t *testing.T, f rosterFrame, owner int, path int, waypoints ...int) {
	t.Helper()
	found := 0
	for _, a := range f.State.Armies {
		for _, id := range a.Members {
			if id != "b3" {
				continue
			}
			found++
			if a.ID != owner || a.Side != "blue" || !slices.Contains(a.Manual, id) {
				t.Fatal("Unexpected owner or manual control")
			}
		}
	}
	if found != 1 {
		t.Fatalf("Expected a single owner, got %d", found)
	}
	for _, u := range f.State.Units {
		if u.ID == "b3" {
			if !slices.Equal(u.Path, []int{path}) || !slices.Equal(u.Waypoints, waypoints) {
				t.Fatalf("Unexpected route: %v %v", u.Path, u.Waypoints)
			}
			return
		}
	}
	t.Fatal("Missing reinforcement")
}

// 同号重建即使成员完全相同，旧确认也不能把增援编入新军。刷新后可以重新确认。
func TestJoinFreeRosterStale(t *testing.T) {
	for _, which := range []string{"gone", "same", "different", "removed"} {
		t.Run(which, func(t *testing.T) {
			h, a, old := joinRosterFixture(t)
			cmd := guardedJoin(old, 20, 1, "b3")
			issue := func(cmd request) rosterFrame { return sendRoster(t, a, cmd, h) }
			gone := rosterArmy(1, "disband")
			if which == "removed" {
				gone = rosterArmy(1, "remove", "b")
			}
			current := issue(gone)
			if _, ok := current.Revisions.ArmyIdentities[1]; ok {
				t.Fatal("Gone identity retained")
			}
			if which != "gone" {
				member := "b"
				if which == "different" {
					member = "b2"
				}
				current = issue(request{"type": "army", "action": "defend", "armyId": 1, "unitIds": []string{member}, "line": []int{2, 3}})
			}
			if old.Revisions.ArmyIdentities[1] == 0 || old.Revisions.ArmyIdentities[1] == current.Revisions.ArmyIdentities[1] {
				t.Fatal("Old identity retained")
			}
			if old.Revisions.Armies[1] == current.Revisions.Armies[1] {
				t.Fatal("Target revision unchanged")
			}
			checkRosterRefusal(t, h, a, cmd, current)
			if which != "gone" {
				got := sendRoster(t, h, guardedJoin(current, 22, 1, "b3"), a)
				checkJoinMarch(t, got, 1, 17, 18)
			}
		})
	}
}

// 接收不改手令，军内已有成员或增援本身收到新命令都不应误拦。
func TestJoinFreeRosterOrders(t *testing.T) {
	for _, which := range []string{"waypoint", "reroute", "member-order", "claimed"} {
		t.Run(which, func(t *testing.T) {
			h, a, old := joinRosterFixture(t)
			cmd := guardedJoin(old, 24, 1, "b3")
			issue := func(cmd request) rosterFrame { return sendRoster(t, a, cmd, h) }
			var before rosterFrame
			target, stops := 17, []int{18}
			switch which {
			case "waypoint":
				before = issue(request{"type": "tactic", "action": "waypoint", "unitId": "b3", "target": 26, "requestId": 27})
				stops = append(stops, 26)
			case "reroute":
				issue(rosterOrder("b3", 24))
				before = issue(request{"type": "tactic", "action": "waypoint", "unitId": "b3", "target": 25, "requestId": 26})
				target, stops = 24, []int{25}
			case "member-order":
				before = issue(rosterOrder("b", 1))
			case "claimed":
				other := issue(request{"type": "army", "action": "defend", "armyId": 2, "unitIds": []string{"b2"}, "line": []int{10, 11}})
				before = issue(guardedJoin(other, 24, 2, "b3"))
				h.send(cmd)
				h.receipt(24, "Invalid army members")
				after := sendRoster(t, h, request{"type": "speed", "speed": 0}, a)
				if !reflect.DeepEqual(before, after) {
					t.Fatal("Claimed reinforcement changed")
				}
				checkJoinMarch(t, after, 2, 17, 18)
				return
			}
			got := sendRoster(t, h, cmd, a)
			if !reflect.DeepEqual(before.State.Units, got.State.Units) {
				t.Fatal("Latest orders changed")
			}
			checkJoinMarch(t, got, 1, target, stops...)
		})
	}
}

func TestJoinFreeRosterConcurrent(t *testing.T) {
	h, a, _ := joinRosterFixture(t)
	f := sendRoster(t, h, request{"type": "army", "action": "defend", "armyId": 2, "unitIds": []string{"b2"}, "line": []int{10, 11}}, a)
	seats := []playerConn{h, a}
	start, sent := make(chan struct{}), make(chan error, 2)
	for i, p := range seats {
		cmd := guardedJoin(f, 30, i+1, "b3")
		go func() { <-start; sent <- p.WriteJSON(cmd) }()
	}
	close(start)
	for range seats {
		if err := <-sent; err != nil {
			t.Fatal(err)
		}
	}
	now := readRoster(t, h)
	if !reflect.DeepEqual(now, readRoster(t, a)) {
		t.Fatal("Divergent team snapshots")
	}
	winner := 0
	if slices.Contains(armyAt(t, now.State, "blue", 2).Members, "b3") {
		winner = 1
	}
	seats[winner].receipt(30, "")
	seats[1-winner].receipt(30, "Invalid army members")
	checkJoinMarch(t, now, winner+1, 17, 18)
}

func TestJoinFreeRosterFields(t *testing.T) {
	h, a, f := joinRosterFixture(t)
	stamp := f.Revisions.ArmyIdentities[1]
	for i, bad := range []any{nil, 1, request{}, request{"army": nil}, request{"army": 0}, request{"army": "1"}, request{"army": 1.5}, request{"army": 1 << 53, "units": []int{1}}, request{"army": stamp, "units": []int{}}, request{"army": stamp, "units": []int{1}, "side": "blue"}} {
		cmd := guardedJoin(f, 31+i, 1, "b3")
		cmd["expectedRoster"] = bad
		h.send(cmd)
		h.receipt(31+i, "Invalid army order")
	}
	for i, bad := range []any{nil, 0, []int{0}, []int{1, 2}, []any{nil}, []string{"1"}, []float64{1.5}, []uint64{1 << 53}} {
		cmd := guardedJoin(f, 60+i, 1, "b3")
		cmd["expectedRoster"].(request)["units"] = bad
		h.send(cmd)
		h.receipt(60+i, "Invalid army order")
	}
	onlyArmy := guardedJoin(f, 70, 1, "b3")
	delete(onlyArmy["expectedRoster"].(request), "units")
	h.send(onlyArmy)
	h.receipt(70, "Invalid army order")
	raw := fmt.Sprintf("{\"type\":\"army\",\"action\":\"join-free\",\"armyId\":1,\"unitIds\":[\"b3\"],\"requestId\":42,\"expectedRoster\":{\"army\":1,\"army\":%d,\"units\":[1]}}", stamp)
	if err := a.WriteMessage(websocket.TextMessage, []byte(raw)); err != nil {
		t.Fatal(err)
	}
	a.receipt(42, "Invalid army order")
	extra := guardedJoin(f, 43, 1, "b3")
	extra["side"] = "blue"
	a.send(extra)
	a.receipt(43, "Invalid army order")
	for i, ids := range [][]string{nil, {"b3", "b"}, {"b", "b3"}, {"b3", "b2"}, {"b3", "r"}, {"b3", "b3"}} {
		cmd := guardedJoin(f, 44+i, 1, "b3")
		cmd["unitIds"] = ids
		a.send(cmd)
		a.receipt(44+i, "Invalid army members")
	}
	if !reflect.DeepEqual(f, sendRoster(t, h, request{"type": "speed", "speed": 0}, a)) {
		t.Fatal("Invalid join changed state or revisions")
	}
}

func TestJoinFreeRosterSide(t *testing.T) {
	g := startGame(t, t.TempDir())
	h, r := g.connect(t), g.connect(t)
	w, _ := h.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": armyScenario()})
	r.enter(request{"type": "join", "name": "乙", "side": "red", "code": w.Code})
	h.next()
	blue := sendRoster(t, h, rosterArmy(1, "form", "b"))
	red := sendRoster(t, r, rosterArmy(1, "form", "r"))
	forged := guardedJoin(blue, 50, 1, "b3")
	forged["expectedRoster"].(request)["army"] = red.Revisions.ArmyIdentities[1]
	h.send(forged)
	h.receipt(50, "Plan changed")
	sendRoster(t, h, guardedJoin(blue, 51, 1, "b3"))
}

// 甲保留确认时的版本，乙先停军。甲尚未处理乙的广播就确认，新停军不得被重新派遣。
func TestJoinFreeRosterStop(t *testing.T) {
	for _, which := range []string{"active", "repeat", "paused", "idle"} {
		t.Run(which, func(t *testing.T) {
			h, a, before := joinRosterFixture(t)
			stop := request{"type": "order", "unitId": "b3", "target": -1, "requestId": 80}
			if which == "paused" {
				before = sendRoster(t, h, rosterArmy(1, "pause"), a)
			}
			if which == "idle" {
				sendRoster(t, h, rosterArmy(1, "disband"), a)
				before = sendRoster(t, h, rosterArmy(1, "form", "b"), a)
			}
			if which == "repeat" {
				before = sendRoster(t, h, stop, a)
			}
			cmd := guardedJoin(before, 81, 1, "b3")
			a.send(stop)
			stopped := readRoster(t, a)
			a.receipt(80, "")
			if stopped.Revisions.Armies[1] != before.Revisions.Armies[1] || stopped.Revisions.Units["b3"] == before.Revisions.Units["b3"] {
				t.Fatal("Unexpected stop revisions")
			}
			h.send(cmd)
			if !reflect.DeepEqual(stopped, readRoster(t, h)) {
				t.Fatal("Stop snapshots differ")
			}
			check := func(f rosterFrame, joined, moving bool) {
				army := armyAt(t, f.State, "blue", 1)
				if joined != slices.Contains(army.Members, "b3") {
					t.Fatal("Unexpected owner")
				}
				for _, u := range f.State.Units {
					if u.ID == "b3" {
						if (len(u.Path) > 0) != moving || len(u.Waypoints) > 0 {
							t.Fatalf("Unexpected route %v %v", u.Path, u.Waypoints)
						}
						t.Logf("joined=%t path=%v waypoints=%v", joined, u.Path, u.Waypoints)
						return
					}
				}
				t.Fatal("Missing reinforcement")
			}
			check(stopped, false, false)
			if which == "paused" || which == "idle" {
				joined := readRoster(t, h)
				h.receipt(81, "")
				if !reflect.DeepEqual(joined, readRoster(t, a)) {
					t.Fatal("Join snapshots differ")
				}
				check(joined, true, false)
				return
			}
			h.receipt(81, "Plan changed")
			if !reflect.DeepEqual(stopped, sendRoster(t, h, request{"type": "speed", "speed": 0}, a)) {
				t.Fatal("Stale confirmation changed stop or revisions")
			}
			fresh := sendRoster(t, h, guardedJoin(stopped, 82, 1, "b3"), a)
			check(fresh, true, true)
		})
	}
}

// 同一支军连续接收两支不同增援。普通编入和解散仍需要最新成员版本。
func TestJoinFreeRosterExpansion(t *testing.T) {
	for _, action := range []string{"join-free", "assign"} {
		t.Run(action, func(t *testing.T) {
			h, a, old := joinRosterFixture(t)
			cmd := guardedJoin(old, 90, 1, "b3")
			other := guardedJoin(old, 91, 1, "b2")
			if action == "assign" {
				other["action"] = action
				other["expectedRoster"].(request)["army"] = old.Revisions.Armies[1]
			}
			expanded := sendRoster(t, a, other, h)
			if expanded.Revisions.ArmyIdentities[1] != old.Revisions.ArmyIdentities[1] || expanded.Revisions.Armies[1] == old.Revisions.Armies[1] {
				t.Fatal("Wrong expansion stamps")
			}
			checkRosterRefusal(t, h, a, request{"type": "army", "armyId": 1, "action": "disband", "expectedRoster": request{"army": old.Revisions.Armies[1]}, "requestId": 92}, expanded)
			stale := guardedJoin(old, 93, 1, "b3")
			stale["action"] = "assign"
			stale["expectedRoster"].(request)["army"] = old.Revisions.Armies[1]
			checkRosterRefusal(t, h, a, stale, expanded)
			got := sendRoster(t, h, cmd, a)
			checkJoinMarch(t, got, 1, 17, 18)
			if !slices.Equal(armyAt(t, got.State, "blue", 1).Members, []string{"b", "b2", "b3"}) {
				t.Fatal("Lost a reinforcement")
			}
		})
	}
}

// 两席同一帧同时发令，两个请求号相同。每席各收两次状态和自己的成功回执。
func TestJoinFreeRosterSameArmyConcurrent(t *testing.T) {
	h, a, _ := joinRosterFixture(t)
	sendRoster(t, h, rosterOrder("b2", 9), a)
	old := sendRoster(t, h, request{"type": "tactic", "action": "waypoint", "unitId": "b2", "target": 10, "requestId": 11}, a)
	seats := []playerConn{h, a}
	units := []string{"b2", "b3"}
	start, sent := make(chan struct{}), make(chan error, 2)
	for i, p := range seats {
		cmd := guardedJoin(old, 95, 1, units[i])
		go func() { <-start; sent <- p.WriteJSON(cmd) }()
	}
	close(start)
	for range seats {
		if err := <-sent; err != nil {
			t.Fatal(err)
		}
	}
	both := func() rosterFrame {
		f := readRoster(t, h)
		if !reflect.DeepEqual(f, readRoster(t, a)) {
			t.Fatal("Roster snapshots diverged")
		}
		if f.Revisions.ArmyIdentities[1] != old.Revisions.ArmyIdentities[1] || !reflect.DeepEqual(f.State.Units, old.State.Units) {
			t.Fatal("Army identity or routes changed")
		}
		return f
	}
	first := both()
	initial := armyAt(t, first.State, "blue", 1)
	if len(initial.Members) != 2 || len(initial.Manual) != 1 {
		t.Fatal("Unexpected first join")
	}
	winner := slices.Index(units, initial.Manual[0])
	if winner < 0 {
		t.Fatal("Unknown reinforcement")
	}
	seats[winner].receipt(95, "")
	last := both()
	seats[1-winner].receipt(95, "")
	if old.Revisions.Armies[1] == first.Revisions.Armies[1] || first.Revisions.Armies[1] == last.Revisions.Armies[1] {
		t.Fatal("Roster revision did not advance")
	}
	final := armyAt(t, last.State, "blue", 1)
	if len(final.Members) != 3 || len(final.Manual) != 2 || !slices.Contains(final.Members, "b") {
		t.Fatal("Lost an army member")
	}
	for _, id := range units {
		if !slices.Contains(final.Members, id) || !slices.Contains(final.Manual, id) {
			t.Fatal("Missing manual reinforcement")
		}
	}
	checkJoinMarch(t, last, 1, 17, 18)
	t.Logf("ACK both: members=%v manual=%v armyIdentity=%d", final.Members, final.Manual, last.Revisions.ArmyIdentities[1])
}
