package server_test

import (
	"encoding/json"
	"fmt"
	"reflect"
	"slices"
	"testing"

	"github.com/gorilla/websocket"
	"wargame/internal/engine"
)

// 两个同方席位共用一条防线和三个阶段，确保错误地执行两次也能被检测出来。
func planGuardFixture(t *testing.T) (playerConn, playerConn, *engine.State) {
	t.Helper()
	game := startGame(t, t.TempDir())
	host, ally := game.connect(t), game.connect(t)
	w, _ := host.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": armyScenario()})
	ally.enter(request{"type": "join", "name": "乙", "side": "blue", "code": w.Code})
	host.next()
	host.accepted(request{"type": "army", "action": "defend", "armyId": 8, "unitIds": []string{"b", "b2"}, "line": []int{0, 1}}, ally)
	host.accepted(request{"type": "army", "action": "queue-attack", "armyId": 8, "line": []int{2, 3}}, ally)
	host.accepted(request{"type": "army", "action": "queue-defend", "armyId": 8, "line": []int{10, 11}}, ally)
	s := host.accepted(request{"type": "army", "action": "queue-attack", "armyId": 8, "line": []int{17, 18}}, ally)
	return host, ally, s
}

func guardedStageRequest(a engine.Army, action string, id int) request {
	line := a.Front
	if a.Mode == "attack" {
		line = a.Offensive
	}
	return request{"type": "army", "armyId": a.ID, "action": action, "requestId": id,
		"expectedPlan": request{"mode": a.Mode, "line": line, "queue": a.Queue}}
}

func planGuardUnchanged(t *testing.T, host, ally playerConn, want *engine.State) {
	t.Helper()
	if !reflect.DeepEqual(want, host.accepted(request{"type": "speed", "speed": 0}, ally)) {
		t.Fatal("Rejected stage order changed the state")
	}
}

func TestPlanGuardConcurrent(t *testing.T) {
	for _, pair := range [][2]string{{"next-stage", "next-stage"}, {"undo-stage", "undo-stage"}, {"next-stage", "undo-stage"}} {
		t.Run(pair[0]+"_"+pair[1], func(t *testing.T) {
			host, ally, s := planGuardFixture(t)
			before := armyAt(t, s, "blue", 8)
			seats := []playerConn{host, ally}
			start := make(chan struct{})
			sent := make(chan error, 2)
			for i, seat := range seats {
				go func() { <-start; sent <- seat.WriteJSON(guardedStageRequest(before, pair[i], 20)) }()
			}
			close(start)
			for range 2 {
				if err := <-sent; err != nil {
					t.Fatal(err)
				}
			}
			first, second := host.next(), ally.next()
			if first.Type != "state" || !reflect.DeepEqual(first, second) {
				t.Fatal("Concurrent orders diverged")
			}
			receipts := []reply{host.next(), ally.next()}
			winner := 0
			if receipts[0].Type == "error" {
				winner = 1
			}
			ok, stale := receipts[winner], receipts[1-winner]
			if ok.Type != "ack" || ok.RequestID != 20 || stale.Type != "error" || stale.RequestID != 20 || stale.Message != "Plan changed" || stale.State != nil {
				t.Fatal("Concurrent stage commands must have exactly one winner")
			}
			a := armyAt(t, first.State, "blue", 8)
			if pair[winner] == "next-stage" {
				if a.Mode != "attack" || !slices.Equal(a.Offensive, before.Queue[0].Line) || !reflect.DeepEqual(a.Queue, before.Queue[1:]) {
					t.Fatal("Incorrect stage advancement")
				}
			} else if a.Mode != before.Mode || !slices.Equal(a.Front, before.Front) || !reflect.DeepEqual(a.Queue, before.Queue[:2]) {
				t.Fatal("Incorrect queue undo")
			}
			planGuardUnchanged(t, host, ally, first.State)
		})
	}
}

func TestPlanGuardExactSnapshot(t *testing.T) {
	host, ally, s := planGuardFixture(t)
	a := armyAt(t, s, "blue", 8)
	for i, change := range []request{
		{"mode": "attack"}, {"line": []int{1, 0}},
		{"queue": a.Queue[:2]},
		{"queue": []engine.ArmyStage{a.Queue[1], a.Queue[0], a.Queue[2]}},
		{"queue": []engine.ArmyStage{a.Queue[0], {Mode: "attack", Line: a.Queue[1].Line}, a.Queue[2]}},
		{"queue": []engine.ArmyStage{a.Queue[0], {Mode: "defend", Line: []int{11, 10}}, a.Queue[2]}},
	} {
		cmd := guardedStageRequest(a, "undo-stage", i+1)
		for k, v := range change {
			cmd["expectedPlan"].(request)[k] = v
		}
		host.send(cmd)
		host.receipt(i+1, "Plan changed")
	}
	planGuardUnchanged(t, host, ally, s)
	// 队友推进之后，当前进攻线与历史防线同时存在，必须用前者核对。
	after := ally.accepted(guardedStageRequest(a, "next-stage", 11), host)
	current := armyAt(t, after, "blue", 8)
	wrong := guardedStageRequest(current, "next-stage", 12)
	wrong["expectedPlan"].(request)["line"] = current.Front
	host.send(wrong)
	host.receipt(12, "Plan changed")
	host.send(guardedStageRequest(a, "undo-stage", 13))
	host.receipt(13, "Plan changed")
	planGuardUnchanged(t, host, ally, after)
	updated := host.accepted(guardedStageRequest(current, "undo-stage", 14), ally)
	if !reflect.DeepEqual(armyAt(t, updated, "blue", 8).Queue, current.Queue[:1]) {
		t.Fatal("Wrong stage removed")
	}
}

func TestPlanGuardLegacyPause(t *testing.T) {
	host, ally, s := planGuardFixture(t)
	a := armyAt(t, s, "blue", 8)
	paused := host.accepted(request{"type": "army", "armyId": 8, "action": "pause"}, ally)
	ally.send(guardedStageRequest(a, "next-stage", 1))
	ally.receipt(1, "Plan is paused")
	planGuardUnchanged(t, host, ally, paused)
	cmd := guardedStageRequest(a, "undo-stage", 2)
	delete(cmd, "requestId")
	host.accepted(cmd, ally)
	ally.accepted(request{"type": "army", "armyId": 8, "action": "undo-stage"}, host)
	host.accepted(request{"type": "army", "armyId": 8, "action": "resume"}, ally)
	last := ally.accepted(request{"type": "army", "armyId": 8, "action": "next-stage", "requestId": 3}, host)
	if got := armyAt(t, last, "blue", 8); got.Mode != "attack" || len(got.Queue) != 0 {
		t.Fatal("Legacy commands failed")
	}
}

// 红方在对方建军前、建军后都只能得到同样的拒绝；双方同军号也必须相互独立。
func TestPlanGuardFaction(t *testing.T) {
	game := startGame(t, t.TempDir())
	host, red := game.connect(t), game.connect(t)
	w, _ := host.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": armyScenario()})
	_, initial := red.enter(request{"type": "join", "name": "乙", "side": "red", "code": w.Code})
	host.next()
	guess := engine.Army{ID: 8, Mode: "defend", Front: []int{1}, Queue: []engine.ArmyStage{{Mode: "attack", Line: []int{2}}}}
	red.send(guardedStageRequest(guess, "next-stage", 1))
	red.receipt(1, "Plan changed")
	host.accepted(request{"type": "army", "action": "defend", "armyId": 8, "unitIds": []string{"b"}, "line": []int{1}})
	before := host.accepted(request{"type": "army", "action": "queue-attack", "armyId": 8, "line": []int{2}})
	red.send(guardedStageRequest(guess, "next-stage", 2))
	red.receipt(2, "Plan changed")
	forged := guardedStageRequest(guess, "undo-stage", 3)
	forged["side"] = "blue"
	red.send(forged)
	red.receipt(3, "Invalid army order")
	if check := host.accepted(request{"type": "speed", "speed": 0}); !reflect.DeepEqual(check, before) || !reflect.DeepEqual(red.next().State, initial.State) {
		t.Fatal("Private stage leaked or changed")
	}
	red.accepted(request{"type": "army", "action": "defend", "armyId": 8, "unitIds": []string{"r"}, "line": []int{6}})
	their := red.accepted(request{"type": "army", "action": "queue-defend", "armyId": 8, "line": []int{5}})
	red.send(guardedStageRequest(guess, "undo-stage", 4))
	red.receipt(4, "Plan changed")
	red.accepted(guardedStageRequest(armyAt(t, their, "red", 8), "next-stage", 5))
	host.accepted(guardedStageRequest(guess, "undo-stage", 6))
}

func TestPlanGuardMalformed(t *testing.T) {
	host, ally, s := planGuardFixture(t)
	a := armyAt(t, s, "blue", 8)
	stage := request{"mode": "attack", "line": []int{2, 3}}
	for i, bad := range []any{nil, 1, []int{}, request{}, request{"mode": "defend", "line": []int{0, 1}},
		request{"mode": "defend", "queue": []any{stage}}, request{"line": []int{0, 1}, "queue": []any{stage}},
		request{"mode": "defend", "line": []int{0, 1}, "queue": nil},
	} {
		cmd := guardedStageRequest(a, "next-stage", i+1)
		cmd["expectedPlan"] = bad
		host.send(cmd)
		host.receipt(i+1, "Invalid army order")
	}
	for i, bad := range []request{
		{"mode": "idle"}, {"Mode": "defend"}, {"side": "blue"}, {"line": nil}, {"line": []int{}}, {"line": []any{nil, 1}},
		{"line": []int{0, 0}}, {"line": []int{-1}}, {"line": []int{48}}, {"line": []any{"0"}}, {"line": []float64{0.5}},
		{"queue": []any{}}, {"queue": []any{stage, stage, stage, stage}}, {"queue": []any{nil}},
		{"queue": []any{request{"mode": "attack", "line": []int{2, 3}, "queue": []any{}}}},
		{"queue": []any{request{"mode": "attack", "line": []any{nil}}}},
		{"queue": []any{request{"mode": "unknown", "line": []int{1}}}},
	} {
		cmd := guardedStageRequest(a, "undo-stage", i+1)
		for k, v := range bad {
			cmd["expectedPlan"].(request)[k] = v
		}
		ally.send(cmd)
		ally.receipt(i+1, "Invalid army order")
	}
	for i, change := range []request{{"unitIds": nil}, {"line": nil}, {"armyId": 0}, {"armyId": 9}, {"action": "pause"}, {"type": "tactic"}, {"expectedArmyIds": []int{8}}, {"extra": 0}} {
		cmd := guardedStageRequest(a, "next-stage", 30+i)
		for k, v := range change {
			cmd[k] = v
		}
		host.send(cmd)
		host.receipt(30+i, "Invalid army order")
	}
	planGuardUnchanged(t, host, ally, s)
}

func TestPlanGuardDuplicateFields(t *testing.T) {
	host, ally, s := planGuardFixture(t)
	for i, raw := range []string{
		`"expectedPlan":null,"expectedPlan":{"mode":"defend","line":[0,1],"queue":[{"mode":"attack","line":[2]}]}`,
		`"expectedPlan":{"mode":"defend","line":[1],"line":[0,1],"queue":[{"mode":"attack","line":[2]}]}`,
		`"expectedPlan":{"mode":"defend","line":[0,1],"queue":[{"mode":"defend","mode":"attack","line":[2]}]}`,
	} {
		data := fmt.Sprintf(`{"type":"army","action":"undo-stage","armyId":8,"requestId":%d,%s}`, i+1, raw)
		if err := host.WriteMessage(websocket.TextMessage, []byte(data)); err != nil {
			t.Fatal(err)
		}
		host.receipt(i+1, "Invalid army order")
	}
	planGuardUnchanged(t, host, ally, s)
}

func TestPlanGuardLongPacket(t *testing.T) {
	const w, h = 96, 64
	m := engine.Scenario{Name: "长线演习", Width: w, Height: h, Cells: make([]engine.Cell, w*h)}
	for i := range m.Cells {
		m.Cells[i].Terrain = "plain"
	}
	m.Cells[15].Objective = true
	m.Units = customScenario().Units
	game := startGame(t, t.TempDir())
	host := game.connect(t)
	host.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": m})
	var state *engine.State
	for j := 0; j < 4; j++ {
		line := make([]int, w)
		for i := range line {
			line[i] = (h-j-1)*w + i
		}
		cmd := request{"type": "army", "action": "queue-defend", "armyId": 8, "line": line}
		if j == 0 {
			cmd["action"] = "attack"
			cmd["unitIds"] = []string{"b"}
		}
		state = host.accepted(cmd)
	}
	a := armyAt(t, state, "blue", 8)
	cmd := guardedStageRequest(a, "next-stage", 100)
	data, err := json.Marshal(cmd)
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("Four full lines: %d bytes", len(data))
	invalid := guardedStageRequest(a, "next-stage", 99)
	invalid["expectedPlan"].(request)["line"] = append(slices.Clone(a.Offensive), w*(h-1)-1)
	host.send(invalid)
	host.receipt(99, "Invalid army order")
	got := host.accepted(cmd)
	if !slices.Equal(armyAt(t, got, "blue", 8).Front, a.Queue[0].Line) {
		t.Fatal("Long snapshot truncated")
	}
}
