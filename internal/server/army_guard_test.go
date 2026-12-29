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

func armySnapshot(a engine.Army) request {
	line := a.Front
	if a.Mode == "attack" {
		line = a.Offensive
	}
	return request{"mode": a.Mode, "line": append([]int{}, line...), "queue": append([]engine.ArmyStage{}, a.Queue...),
		"members": slices.Clone(a.Members), "manual": append([]string{}, a.Manual...), "paused": a.Paused}
}

func drawWithSnapshot(a engine.Army, action string, id int) request {
	return request{"type": "army", "armyId": a.ID, "action": action, "line": []int{17, 18}, "expectedArmy": armySnapshot(a), "requestId": id}
}

func armyGuardFixture(t *testing.T) (playerConn, playerConn, *engine.State) {
	t.Helper()
	game := startGame(t, t.TempDir())
	host, ally := game.connect(t), game.connect(t)
	w, _ := host.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": armyScenario()})
	ally.enter(request{"type": "join", "name": "乙", "side": "blue", "code": w.Code})
	host.next()
	idle := host.accepted(request{"type": "army", "action": "form", "armyId": 8, "unitIds": []string{"b", "b2"}}, ally)
	return host, ally, idle
}

func checkArmyGuardUnchanged(t *testing.T, host, ally playerConn, s *engine.State) {
	t.Helper()
	if !reflect.DeepEqual(s, host.accepted(request{"type": "speed", "speed": 0}, ally)) {
		t.Fatal("Rejected army snapshot changed state")
	}
}

func TestArmyGuardIdleAndLegacy(t *testing.T) {
	host, ally, s := armyGuardFixture(t)
	a := armyAt(t, s, "blue", 8)
	cmd := drawWithSnapshot(a, "defend", 1)
	cmd["line"] = []int{0, 1}
	delete(cmd, "requestId")
	state := ally.accepted(cmd, host)
	host.send(drawWithSnapshot(a, "attack", 2))
	host.receipt(2, "Plan changed")
	checkArmyGuardUnchanged(t, host, ally, state)
	// 缺省快照仍允许旧客户端编组画线、替换与追加。
	host.accepted(request{"type": "army", "armyId": 3, "action": "attack", "unitIds": []string{"b3"}, "line": []int{24}}, ally)
	host.accepted(request{"type": "army", "armyId": 8, "action": "attack", "line": []int{2, 3}}, ally)
	legacy := host.accepted(request{"type": "army", "armyId": 8, "action": "queue-defend", "line": []int{8}, "requestId": 3}, ally)
	a = armyAt(t, legacy, "blue", 8)
	if !slices.Equal(a.Offensive, []int{2, 3}) || len(a.Queue) != 1 {
		t.Fatal("Legacy draw failed")
	}
	got := host.accepted(drawWithSnapshot(a, "queue-attack", 4), ally)
	if len(armyAt(t, got, "blue", 8).Queue) != 2 {
		t.Fatal("Attack snapshot used the previous front")
	}
}

func TestArmyGuardConcurrent(t *testing.T) {
	for _, pair := range [][2]string{{"defend", "attack"}, {"queue-defend", "queue-attack"}, {"attack", "queue-defend"}} {
		t.Run(pair[0]+"_"+pair[1], func(t *testing.T) {
			host, ally, initial := armyGuardFixture(t)
			s := host.accepted(drawWithSnapshot(armyAt(t, initial, "blue", 8), "defend", 1), ally)
			a := armyAt(t, s, "blue", 8)
			start := make(chan struct{})
			sent := make(chan error, 2)
			for i, p := range []playerConn{host, ally} {
				go func() {
					cmd := drawWithSnapshot(a, pair[i], 9)
					cmd["line"] = []int{1 + i}
					<-start
					sent <- p.WriteJSON(cmd)
				}()
			}
			close(start)
			for range 2 {
				if err := <-sent; err != nil {
					t.Fatal(err)
				}
			}
			one, two := host.next(), ally.next()
			if one.Type != "state" || !reflect.DeepEqual(one, two) {
				t.Fatal("Different shared army state")
			}
			replies := []reply{host.next(), ally.next()}
			winner := 0
			if replies[0].Type == "error" {
				winner = 1
			}
			ack, fail := replies[winner], replies[1-winner]
			if ack.Type != "ack" || ack.RequestID != 9 || fail.Type != "error" || fail.RequestID != 9 || fail.Message != "Plan changed" || fail.State != nil {
				t.Fatal("Expected exactly one successful army order")
			}
			updated := armyAt(t, one.State, "blue", 8)
			line := []int{1 + winner}
			if strings.HasPrefix(pair[winner], "queue-") {
				if !reflect.DeepEqual(updated.Queue, []engine.ArmyStage{{Mode: strings.TrimPrefix(pair[winner], "queue-"), Line: line}}) || !slices.Equal(updated.Front, a.Front) {
					t.Fatal("Incorrect queue update")
				}
			} else if updated.Mode != pair[winner] || !reflect.DeepEqual(armySnapshot(updated)["line"], line) || len(updated.Queue) != 0 {
				t.Fatal("Incorrect replacement")
			}
			checkArmyGuardUnchanged(t, host, ally, one.State)
		})
	}
}

func TestArmyGuardChangesAndSets(t *testing.T) {
	host, ally, s := armyGuardFixture(t)
	s = host.accepted(drawWithSnapshot(armyAt(t, s, "blue", 8), "defend", 1), ally)
	// 队友依次改暂停、成员、手操，旧图线始终不变，陈旧命令仍应拒绝。
	for i, change := range []request{
		{"type": "army", "armyId": 8, "action": "pause"},
		{"type": "army", "armyId": 8, "action": "resume"},
		{"type": "army", "armyId": 8, "action": "assign", "unitIds": []string{"b3"}},
		{"type": "order", "unitId": "b", "target": 1},
		{"type": "order", "unitId": "b2", "target": 9},
	} {
		stale := drawWithSnapshot(armyAt(t, s, "blue", 8), "attack", i+10)
		s = ally.accepted(change, host)
		host.send(stale)
		host.receipt(i+10, "Plan changed")
		checkArmyGuardUnchanged(t, host, ally, s)
	}
	a := armyAt(t, s, "blue", 8)
	if len(a.Manual) != 2 || len(a.Members) != 3 {
		t.Fatal("Expected two manual members")
	}
	cmd := drawWithSnapshot(a, "queue-defend", 20)
	expected := cmd["expectedArmy"].(request)
	slices.Reverse(expected["members"].([]string))
	slices.Reverse(expected["manual"].([]string))
	state := host.accepted(cmd, ally)
	if len(armyAt(t, state, "blue", 8).Queue) != 1 {
		t.Fatal("Set order affected equality")
	}
}

func TestArmyGuardPlanOrder(t *testing.T) {
	host, ally, s := armyGuardFixture(t)
	for i, action := range []string{"defend", "queue-attack", "queue-defend"} {
		cmd := drawWithSnapshot(armyAt(t, s, "blue", 8), action, i+1)
		cmd["line"] = []int{2 * i, 2*i + 1}
		s = host.accepted(cmd, ally)
	}
	a := armyAt(t, s, "blue", 8)
	for i, bad := range []request{
		{"mode": "attack"}, {"line": []int{1, 0}}, {"queue": []engine.ArmyStage{a.Queue[1], a.Queue[0]}},
		{"queue": []engine.ArmyStage{{Mode: "attack", Line: []int{3, 2}}, a.Queue[1]}},
		{"members": []string{"b", "b3"}}, {"manual": []string{"b2"}},
	} {
		cmd := drawWithSnapshot(a, "defend", 20+i)
		for k, v := range bad {
			cmd["expectedArmy"].(request)[k] = v
		}
		host.send(cmd)
		host.receipt(20+i, "Plan changed")
	}
	checkArmyGuardUnchanged(t, host, ally, s)
}

func TestArmyGuardMovement(t *testing.T) {
	game := startGame(t, t.TempDir())
	host := game.connect(t)
	host.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": armyScenario()})
	s := host.accepted(request{"type": "army", "action": "attack", "armyId": 8, "unitIds": []string{"b"}, "line": []int{1}})
	cmd := drawWithSnapshot(armyAt(t, s, "blue", 8), "queue-defend", 1)
	host.accepted(request{"type": "speed", "speed": 8})
	tick := host.next()
	if tick.Type != "state" || tick.State.Units[0].Progress <= 0 {
		t.Fatal("Expected active movement")
	}
	host.accepted(request{"type": "speed", "speed": 0})
	got := host.accepted(cmd)
	if len(armyAt(t, got, "blue", 8).Queue) != 1 {
		t.Fatal("Movement invalidated snapshot")
	}
}

func TestArmyGuardPrivate(t *testing.T) {
	game := startGame(t, t.TempDir())
	host, red := game.connect(t), game.connect(t)
	w, _ := host.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": armyScenario()})
	_, initial := red.enter(request{"type": "join", "name": "乙", "side": "red", "code": w.Code})
	host.next()
	guess := engine.Army{Mode: "defend", ID: 8, Members: []string{"b"}, Front: []int{1}}
	red.send(drawWithSnapshot(guess, "attack", 1))
	red.receipt(1, "Plan changed")
	before := host.accepted(request{"type": "army", "armyId": 8, "action": "defend", "unitIds": []string{"b"}, "line": []int{1}})
	red.send(drawWithSnapshot(guess, "defend", 2))
	red.receipt(2, "Plan changed")
	forged := drawWithSnapshot(guess, "queue-attack", 3)
	forged["side"] = "blue"
	red.send(forged)
	red.receipt(3, "Invalid army order")
	if check := host.accepted(request{"type": "speed", "speed": 0}); !reflect.DeepEqual(check, before) || !reflect.DeepEqual(red.next().State, initial.State) {
		t.Fatal("Private army leaked or changed")
	}
	their := red.accepted(request{"type": "army", "armyId": 8, "action": "defend", "unitIds": []string{"r"}, "line": []int{1}})
	red.send(drawWithSnapshot(guess, "queue-defend", 4))
	red.receipt(4, "Plan changed")
	red.accepted(drawWithSnapshot(armyAt(t, their, "red", 8), "attack", 5))
	host.accepted(drawWithSnapshot(guess, "attack", 6))
}

func TestArmyGuardMalformed(t *testing.T) {
	host, ally, s := armyGuardFixture(t)
	a := armyAt(t, s, "blue", 8)
	for i, key := range []string{"members", "manual", "line", "queue", "paused", "mode"} {
		for j := range 2 {
			id := 2*i + j + 1
			cmd := drawWithSnapshot(a, "attack", id)
			snap := cmd["expectedArmy"].(request)
			if j == 0 {
				delete(snap, key)
			} else {
				snap[key] = nil
			}
			host.send(cmd)
			host.receipt(id, "Invalid army order")
		}
	}
	for i, bad := range []request{
		{"mode": "defend"}, {"line": []int{0}}, {"paused": true}, {"paused": 0}, {"manual": []string{"b"}},
		{"members": []string{}}, {"members": []string{"b", "b"}}, {"members": []string{"!"}}, {"members": []string{strings.Repeat("a", 49)}},
		{"members": []any{nil}}, {"Mode": "idle"}, {"side": "blue"}, {"queue": []any{nil}},
		{"mode": "attack", "line": []any{nil}}, {"mode": "attack", "line": []int{0, 0}}, {"mode": "attack", "line": []int{48}},
		{"mode": "attack", "line": []int{0}, "manual": []string{"b3"}}, {"mode": "attack", "line": []int{0}, "manual": []string{"b", "b"}},
	} {
		cmd := drawWithSnapshot(a, "defend", i+1)
		for k, v := range bad {
			cmd["expectedArmy"].(request)[k] = v
		}
		ally.send(cmd)
		ally.receipt(i+1, "Invalid army order")
	}
	for i, change := range []request{{"unitIds": []string{"b"}}, {"unitIds": nil}, {"expectedArmy": nil}, {"armyId": 0}, {"armyId": 9}, {"action": "clear"}, {"type": "tactic"}, {"expectedPlan": nil}, {"extra": true}} {
		cmd := drawWithSnapshot(a, "attack", 30+i)
		for k, v := range change {
			cmd[k] = v
		}
		host.send(cmd)
		host.receipt(30+i, "Invalid army order")
	}
	checkArmyGuardUnchanged(t, host, ally, s)
}

func TestArmyGuardDuplicateAndQueue(t *testing.T) {
	host, ally, s := armyGuardFixture(t)
	s = host.accepted(drawWithSnapshot(armyAt(t, s, "blue", 8), "defend", 1), ally)
	a := armyAt(t, s, "blue", 8)
	stage := request{"mode": "attack", "line": []int{0}}
	for i, bad := range []any{
		[]any{stage, stage, stage, stage}, []any{nil}, []any{request{"mode": "attack", "line": []int{0}, "queue": nil}},
		[]any{request{"mode": "defend", "line": []any{nil}}}, []any{request{"mode": "idle", "line": []int{0}}},
	} {
		cmd := drawWithSnapshot(a, "queue-defend", 10+i)
		cmd["expectedArmy"].(request)["queue"] = bad
		host.send(cmd)
		host.receipt(10+i, "Invalid army order")
	}
	cmd := drawWithSnapshot(a, "attack", 20)
	data, err := json.Marshal(cmd)
	if err != nil {
		t.Fatal(err)
	}
	for _, k := range []string{"expectedArmy", "members", "paused", "line"} {
		key := "\"" + k + "\":"
		raw := strings.Replace(string(data), key, key+"null,"+key, 1)
		if err := host.WriteMessage(websocket.TextMessage, []byte(raw)); err != nil {
			t.Fatal(err)
		}
		host.receipt(20, "Invalid army order")
	}
	checkArmyGuardUnchanged(t, host, ally, s)
}

func TestArmyGuardLongFrame(t *testing.T) {
	for _, compressed := range []bool{false, true} {
		t.Run(fmt.Sprintf("compressed_%t", compressed), func(t *testing.T) {
			const w, h = 96, 64
			m := engine.Scenario{Name: "长线演习", Width: w, Height: h, Cells: make([]engine.Cell, w*h)}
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
			game := startGame(t, t.TempDir())
			host, _ := game.measured(t, compressed)
			host.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": m})
			var state *engine.State
			for j := 0; j < 4; j++ {
				line := make([]int, w)
				for i := range line {
					line[i] = (h-j-1)*w + i
				}
				cmd := request{"type": "army", "action": "queue-defend", "armyId": 8, "line": line}
				if j == 0 {
					cmd["action"] = "defend"
					cmd["unitIds"] = ids
				}
				state = host.accepted(cmd)
			}
			a := armyAt(t, state, "blue", 8)
			cmd := drawWithSnapshot(a, "attack", 21)
			cmd["line"] = a.Front
			snap := cmd["expectedArmy"].(request)
			snap["manual"] = ids
			data, err := json.Marshal(cmd)
			if err != nil || len(data) <= 8192 || len(data) >= 10<<10 {
				t.Fatalf("Unexpected large snapshot size: %d", len(data))
			}
			t.Logf("Full manual snapshot: %d bytes", len(data))
			// 全员手操是合法形状，但与此刻的部队状态不符，应当拒绝且保留连接。
			host.send(cmd)
			host.receipt(21, "Plan changed")
			snap["manual"] = []string{}
			cmd["requestId"] = 22
			data, err = json.Marshal(cmd)
			if err != nil || len(data) <= 4096 {
				t.Fatal("Expected a frame above the legacy limit")
			}
			t.Logf("Valid large order: %d bytes", len(data))
			got := host.accepted(cmd)
			if !slices.Equal(armyAt(t, got, "blue", 8).Offensive, a.Front) {
				t.Fatal("Long line truncated")
			}
			// 明文和压缩连接均限制解压后的字节数。
			huge := append(data, []byte(strings.Repeat(" ", (10<<10)+1-len(data)))...)
			if err := host.WriteMessage(websocket.TextMessage, huge); err != nil {
				t.Fatal(err)
			}
			_ = host.SetReadDeadline(time.Now().Add(3 * time.Second))
			if _, _, err := host.ReadMessage(); !websocket.IsCloseError(err, websocket.CloseMessageTooBig) {
				t.Fatalf("Expected close 1009: %v", err)
			}
		})
	}
}

// 快照获取后队友新增手操或归队，追加不得替换当下路线，直接重画仍须重新确认。
func TestArmyGuardAppendManualChange(t *testing.T) {
	for _, mode := range []string{"attack", "defend"} {
		t.Run(mode, func(t *testing.T) {
			host, ally, s := armyGuardFixture(t)
			s = host.accepted(drawWithSnapshot(armyAt(t, s, "blue", 8), "defend", 1), ally)
			// 预置一段队列，验证原阶段保留，同时两份视图都包含阶段进度。
			s = host.accepted(request{"type": "army", "action": "queue-defend", "armyId": 8, "line": []int{10, 11}}, ally)
			for i, change := range []request{
				{"type": "order", "unitId": "b", "target": 1},
				{"type": "army", "armyId": 8, "action": "return-unit", "unitIds": []string{"b"}},
			} {
				before := armyAt(t, s, "blue", 8)
				changed := ally.accepted(change, host)
				now := armyAt(t, changed, "blue", 8)
				if slices.Equal(before.Manual, now.Manual) {
					t.Fatal("Expected a manual membership change")
				}
				if i == 0 && !slices.ContainsFunc(changed.Units, func(u engine.Unit) bool { return u.ID == "b" && slices.Equal(u.Path, []int{1}) }) {
					t.Fatal("Expected an active manual path")
				}
				host.send(drawWithSnapshot(before, mode, 10+i))
				host.receipt(10+i, "Plan changed")
				checkArmyGuardUnchanged(t, host, ally, changed)
				cmd := drawWithSnapshot(before, "queue-"+mode, 20+i)
				cmd["line"] = []int{2 + i}
				s = host.accepted(cmd, ally)
				got := armyAt(t, s, "blue", 8)
				now.Queue = append(slices.Clone(now.Queue), engine.ArmyStage{Mode: mode, Line: []int{2 + i}})
				if !reflect.DeepEqual(got, now) || !reflect.DeepEqual(s.Units, changed.Units) {
					t.Fatal("Append changed more than the queue")
				}
			}
		})
	}
}

func TestArmyGuardAppendStillValidates(t *testing.T) {
	host, ally, s := armyGuardFixture(t)
	s = host.accepted(drawWithSnapshot(armyAt(t, s, "blue", 8), "defend", 1), ally)
	a := armyAt(t, s, "blue", 8)
	for i, bad := range []any{nil, []string{"b", "b"}, []string{"b3"}, []string{""}, "b", []any{nil}} {
		cmd := drawWithSnapshot(a, "queue-defend", 10+i)
		cmd["expectedArmy"].(request)["manual"] = bad
		host.send(cmd)
		host.receipt(10+i, "Invalid army order")
	}
	missing := drawWithSnapshot(a, "queue-attack", 16)
	delete(missing["expectedArmy"].(request), "manual")
	host.send(missing)
	host.receipt(16, "Invalid army order")
	// 即便同时存在手操差异，其余五项的变化也都必须拒绝。
	for i, change := range []request{
		{"mode": "attack"}, {"line": []int{1}}, {"paused": true}, {"members": []string{"b", "b3"}},
		{"queue": []engine.ArmyStage{{Mode: "attack", Line: []int{3}}}},
	} {
		cmd := drawWithSnapshot(a, "queue-attack", 20+i)
		snap := cmd["expectedArmy"].(request)
		snap["manual"] = []string{"b"}
		for k, v := range change {
			snap[k] = v
		}
		host.send(cmd)
		host.receipt(20+i, "Plan changed")
	}
	checkArmyGuardUnchanged(t, host, ally, s)
}
