package server_test

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"

	"wargame/internal/engine"
)

func armyScenario() engine.Scenario {
	m := customScenario()
	for i, at := range []int{8, 16, 15} {
		u := m.Units[0]
		if i == 2 {
			u = m.Units[1]
		}
		u.At = at
		u.ID = fmt.Sprintf("%s%d", u.ID, i+2)
		m.Units = append(m.Units, u)
	}
	return m
}

func TestArmyLongLineAndMaximumIDs(t *testing.T) {
	const w, h = 96, 64
	m := engine.Scenario{Name: "宽正面演习", Width: w, Height: h, Cells: make([]engine.Cell, w*h)}
	for i := range m.Cells {
		m.Cells[i].Terrain = "plain"
	}
	m.Cells[w].Objective = true
	ids := make([]string, 63)
	for i := range ids {
		ids[i] = fmt.Sprintf("%s%02d", strings.Repeat("x", 46), i)
		m.Units = append(m.Units, engine.Unit{ID: ids[i], Name: "步兵", Side: "blue", Kind: "infantry", At: w*(h-2) + i, HP: 100, Morale: 100, Supply: 100})
	}
	m.Units = append(m.Units, engine.Unit{ID: "red", Name: "骑兵", Side: "red", Kind: "cavalry", At: 0, HP: 100, Morale: 100, Supply: 100})
	line := make([]int, w)
	for i := range line {
		line[i] = w*(h-1) + i
	}
	game := startGame(t, t.TempDir())
	host, _ := game.measured(t, true)
	host.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": m})
	state := host.accepted(request{"type": "army", "armyId": 8, "action": "defend", "line": line, "unitIds": ids, "requestId": 91})
	a := armyAt(t, state, "blue", 8)
	if !slices.Equal(a.Front, line) || len(a.Members) != 63 || len(a.Targets) != 63 {
		t.Fatal("large order truncated")
	}
	host.send(request{"type": "army", "armyId": 8, "action": "attack", "line": append(line, w*(h-1)-1), "requestId": 92})
	host.receipt(92, "Invalid line")
	check := host.accepted(request{"type": "speed", "speed": 0})
	if !reflect.DeepEqual(check, state) {
		t.Fatal("invalid 97-cell order changed the plan")
	}
}

// 精确读取一份快照及可选回执，不跳过意外广播。
func (p playerConn) accepted(req request, peers ...playerConn) *engine.State {
	p.test.Helper()
	p.send(req)
	msg := p.next()
	if msg.Type != "state" {
		p.test.Fatalf("expected state after %v, got %s %q", req["action"], msg.Type, msg.Message)
	}
	if id, _ := req["requestId"].(int); id != 0 {
		p.receipt(id, "")
	}
	for _, peer := range peers {
		if got := peer.next(); !reflect.DeepEqual(msg, got) {
			p.test.Fatalf("teammate received different state after %v", req["action"])
		}
	}
	return msg.State
}

func armyAt(t *testing.T, s *engine.State, side string, id int) engine.Army {
	t.Helper()
	for _, a := range s.Armies {
		if a.Side != side {
			t.Fatal("opposing army exposed")
		}
	}
	for _, a := range s.Armies {
		if a.ID == id {
			return a
		}
	}
	t.Fatalf("missing %s army %d", side, id)
	return engine.Army{}
}

func TestArmySideViewsAndRestart(t *testing.T) {
	dir := t.TempDir()
	game := startGame(t, dir)
	host, _ := game.measured(t, true)
	ally := game.connect(t)
	red, _ := game.measured(t, true)
	hw, _ := host.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": armyScenario()})
	aw, _ := ally.enter(request{"type": "join", "name": "乙", "side": "blue", "code": hw.Code})
	host.next()
	rw, _ := red.enter(request{"type": "join", "name": "丙", "side": "red", "code": hw.Code})
	host.next()
	ally.next()

	front, attack := []int{17, 18, 19}, []int{26, 27, 28}
	formed := ally.accepted(request{"type": "army", "armyId": 1, "action": "defend", "unitIds": []string{"b", "b2"}, "line": front, "requestId": 1}, host)
	a := armyAt(t, formed, "blue", 1)
	if !slices.Equal(a.Front, front) || a.Mode != "defend" || len(a.Targets) != 2 || a.Targets["b"] == a.Targets["b2"] {
		t.Fatal("new army did not deploy to separate targets")
	}
	// 零编号和省略编号都只同步给队友。失败的军令只能向发起者返回一条错误。
	ally.accepted(request{"type": "army", "armyId": 1, "action": "pause", "requestId": 0}, host)
	ally.send(request{"type": "army", "armyId": 1, "action": "appoint", "requestId": 6})
	ally.receipt(6, "Invalid general")
	host.accepted(request{"type": "army", "armyId": 1, "action": "appoint", "general": 2, "requestId": 2}, ally)
	plan := ally.accepted(request{"type": "army", "armyId": 1, "action": "attack", "line": attack}, host)
	a = armyAt(t, plan, "blue", 1)
	if a.Mode != "attack" || a.Paused || a.General != 2 || !slices.Equal(a.Front, front) || !slices.Equal(a.Offensive, attack) {
		t.Fatal("offensive or general lost")
	}
	for _, u := range plan.Units {
		if slices.Contains(a.Members, u.ID) && u.General != 2 {
			t.Fatal("commander not applied to all members")
		}
	}
	manual := host.accepted(request{"type": "order", "unitId": "b", "target": -1, "requestId": 3}, ally)
	a = armyAt(t, manual, "blue", 1)
	if _, assigned := a.Targets["b"]; assigned || !slices.Equal(a.Manual, []string{"b"}) {
		t.Fatal("manual override not reflected")
	}

	// 两方使用相同的槽号、请求编号和将领编号，前面的蓝方军令不能给红方插入任何消息。
	red.accepted(request{"type": "army", "armyId": 1, "action": "attack", "unitIds": []string{"r", "r4"}, "line": []int{14}, "requestId": 1, "side": "blue"})
	redPlan := red.accepted(request{"type": "army", "armyId": 1, "action": "appoint", "general": 2, "requestId": 2})
	ra := armyAt(t, redPlan, "red", 1)
	if len(redPlan.Armies) != 1 || ra.General != 2 || !slices.Equal(ra.Offensive, []int{14}) || len(ra.Front) != 0 {
		t.Fatal("same slot mixed across sides")
	}
	red.send(request{"type": "army", "armyId": 1, "action": "assign", "unitIds": []string{"b"}, "side": "blue", "requestId": 4})
	red.receipt(4, "Invalid army members")
	// 用公开控速消息分隔两批请求，可确定此前没有多余广播或回执。
	syncBlue := host.accepted(request{"type": "speed", "speed": 0}, ally)
	if !reflect.DeepEqual(syncBlue, manual) || !reflect.DeepEqual(red.next().State, redPlan) {
		t.Fatal("private plan or rejected order affected another view")
	}
	game.stop()

	data, err := os.ReadFile(filepath.Join(dir, hw.Code+".json"))
	if err != nil {
		t.Fatal(err)
	}
	var saved struct{ State engine.State }
	if err := json.Unmarshal(data, &saved); err != nil {
		t.Fatal(err)
	}
	if len(saved.State.Armies) != 2 || engine.ValidateState(&saved.State) != nil {
		t.Fatal("incomplete army save")
	}
	game = startGame(t, dir)
	back := game.connect(t)
	_, blueRestored := back.enter(request{"type": "resume", "code": aw.Code, "token": aw.Token, "side": "red"})
	_, redRestored := game.connect(t).enter(request{"type": "resume", "code": rw.Code, "token": rw.Token, "side": "blue"})
	if !reflect.DeepEqual(blueRestored.State, manual) || !reflect.DeepEqual(redRestored.State, redPlan) || blueRestored.Speed != 0 {
		t.Fatal("army history changed across restart")
	}
	back.next()
	resumed := back.accepted(request{"type": "army", "armyId": 1, "action": "resume", "requestId": 5})
	a = armyAt(t, resumed, "blue", 1)
	if len(a.Manual) != 0 || a.Paused || len(a.Targets) != 2 {
		t.Fatal("resume did not return members to plan")
	}
}

func TestArmyLifecycleAndRefusals(t *testing.T) {
	game := startGame(t, t.TempDir())
	host := game.connect(t)
	host.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": armyScenario()})
	for i, tc := range []struct {
		req    request
		reason string
	}{
		{request{"armyId": 9, "action": "form", "unitIds": []string{"b"}}, "Invalid army"},
		{request{"armyId": 8, "action": "attack", "unitIds": []string{"b", "r"}, "line": []int{1}}, "Invalid army members"},
		{request{"armyId": 8, "action": "attack", "unitIds": []string{"b", "missing"}, "line": []int{1}}, "Invalid army members"},
		{request{"armyId": 8, "action": "attack", "unitIds": []string{"b"}, "line": []int{0, 0}}, "Invalid line"},
		{request{"armyId": 8, "action": "defend", "unitIds": []string{"b"}, "line": []int{0, 7}}, "Invalid line"},
		{request{"armyId": 8, "action": "defend", "unitIds": []string{"b"}, "line": []any{nil}}, "Invalid line"},
		{request{"armyId": 8, "action": "form", "unitIds": []string{"b", "b"}}, "Invalid army members"},
		{request{"armyId": 8, "action": "pause"}, "Army not found"},
	} {
		tc.req["type"], tc.req["requestId"] = "army", i+1
		host.send(tc.req)
		host.receipt(i+1, tc.reason)
	}
	formed := host.accepted(request{"type": "army", "armyId": 8, "action": "form", "unitIds": []string{"b"}, "requestId": 9})
	if len(formed.Armies) != 1 || armyAt(t, formed, "blue", 8).Mode != "idle" {
		t.Fatal("failed army orders changed state")
	}
	host.accepted(request{"type": "army", "armyId": 8, "action": "assign", "unitIds": []string{"b2", "b3"}, "requestId": 10})
	kept := host.accepted(request{"type": "army", "armyId": 8, "action": "remove", "unitIds": []string{"b3"}, "requestId": 11})
	if !slices.Equal(armyAt(t, kept, "blue", 8).Members, []string{"b", "b2"}) {
		t.Fatal("wrong remaining members")
	}
	host.accepted(request{"type": "army", "armyId": 8, "action": "appoint", "general": 1, "requestId": 12})
	host.send(request{"type": "army", "armyId": 8, "action": "appoint", "general": nil, "requestId": 13})
	host.receipt(13, "Invalid general")
	host.send(request{"type": "tactic", "unitId": "b", "action": "appoint", "target": 3, "requestId": 14})
	host.receipt(14, "Use army appointment")
	fired := host.accepted(request{"type": "army", "armyId": 8, "action": "appoint", "general": 0, "requestId": 15})
	if armyAt(t, fired, "blue", 8).General != 0 {
		t.Fatal("general zero ignored")
	}
	host.accepted(request{"type": "army", "armyId": 8, "action": "defend", "line": []int{0}, "requestId": 16})
	paused := host.accepted(request{"type": "army", "armyId": 8, "action": "pause", "requestId": 17})
	if a := armyAt(t, paused, "blue", 8); !a.Paused || !slices.Equal(a.Front, []int{0}) {
		t.Fatal("pause lost point plan")
	}
	cleared := host.accepted(request{"type": "army", "armyId": 8, "action": "clear", "requestId": 18})
	if a := armyAt(t, cleared, "blue", 8); a.Mode != "idle" || a.Paused || len(a.Front) != 0 || len(a.Targets) != 0 {
		t.Fatal("clear retained active plan")
	}
	done := host.accepted(request{"type": "army", "armyId": 8, "action": "disband", "requestId": 19})
	if len(done.Armies) != 0 {
		t.Fatal("disbanded army retained")
	}
}

func TestArmyConcurrentForm(t *testing.T) {
	game := startGame(t, t.TempDir())
	seats := []playerConn{game.connect(t), game.connect(t)}
	w, _ := seats[0].enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": armyScenario()})
	seats[1].enter(request{"type": "join", "name": "乙", "side": "blue", "code": w.Code})
	seats[0].next()
	ids := []string{"b", "b2"}
	start := make(chan struct{})
	sent := make(chan error, 2)
	for i, p := range seats {
		go func() {
			<-start
			sent <- p.WriteJSON(request{"type": "army", "armyId": 1, "action": "form", "unitIds": []string{ids[i]}, "requestId": 42})
		}()
	}
	close(start)
	for range seats {
		if err := <-sent; err != nil {
			t.Fatal(err)
		}
	}
	one, two := seats[0].next(), seats[1].next()
	if one.Type != "state" || !reflect.DeepEqual(one, two) || len(one.State.Armies) != 1 {
		t.Fatal("concurrent army creation diverged")
	}
	a := one.State.Armies[0]
	if len(a.Members) != 1 {
		t.Fatal("conflicting member lists merged")
	}
	winner := slices.Index(ids, a.Members[0])
	if winner < 0 {
		t.Fatal("unexpected winning member")
	}
	seats[winner].receipt(42, "")
	seats[1-winner].receipt(42, "Army slot occupied")
}

func TestArmyPauseRestoreAndAdvance(t *testing.T) {
	dir := t.TempDir()
	game := startGame(t, dir)
	host := game.connect(t)
	w, _ := host.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": armyScenario()})
	host.accepted(request{"type": "army", "action": "attack", "armyId": 2, "unitIds": []string{"b"}, "line": []int{1}, "requestId": 1})
	paused := host.accepted(request{"type": "army", "action": "pause", "armyId": 2, "requestId": 2})
	game.stop()
	game = startGame(t, dir)
	back := game.connect(t)
	_, restored := back.enter(request{"type": "resume", "token": w.Token, "code": w.Code})
	if !reflect.DeepEqual(restored.State, paused) || !armyAt(t, restored.State, "blue", 2).Paused {
		t.Fatal("paused plan lost across restart")
	}
	back.accepted(request{"type": "speed", "speed": 8})
	tick := back.next()
	if tick.Type != "state" || tick.State.Minute != 8 || tick.State.Units[0].At != 0 || tick.State.Units[0].Progress != 0 || len(tick.State.Units[0].Path) != 0 {
		t.Fatal("paused army moved")
	}
	back.accepted(request{"type": "army", "armyId": 2, "action": "resume", "requestId": 3})
	advance := back.next()
	if advance.Type != "state" || advance.State.Minute != 16 || advance.State.Units[0].Progress <= 0 || armyAt(t, advance.State, "blue", 2).Targets["b"] != 1 {
		t.Fatal("resumed army did not advance automatically")
	}
}
