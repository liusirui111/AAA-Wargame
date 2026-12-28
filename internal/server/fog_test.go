package server_test

import (
	"reflect"
	"strings"
	"testing"

	"wargame/internal/engine"
)

func (p playerConn) receipt(id int, message string) {
	p.test.Helper()
	got := p.next()
	kind := "ack"
	if message != "" {
		kind = "error"
	}
	if got.Type != kind || got.RequestID != id || got.Message != message || got.State != nil {
		p.test.Fatalf("unexpected receipt: %q %d %q", got.Type, got.RequestID, got.Message)
	}
}

func TestCommandReceipts(t *testing.T) {
	game := startGame(t, t.TempDir())
	host, ally := game.connect(t), game.connect(t)
	scenario := customScenario()
	w, _ := host.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": scenario})
	ally.enter(request{"type": "join", "name": "乙", "side": "blue", "code": w.Code})
	host.next()
	ally.send(request{"type": "tactic", "unitId": "b", "action": "dig", "target": -1, "requestId": 701})
	for _, p := range []playerConn{host, ally} {
		msg := p.next()
		if msg.Type != "state" || msg.State.Units[0].Stance != "dig" || msg.State.Units[0].Until != 30 {
			t.Fatal("missing teammate tactic update")
		}
	}
	ally.receipt(701, "")

	// 同一个编号只由发起命令的连接解释。两人的回执不会进入对方队列。
	host.send(request{"type": "order", "unitId": "b", "target": 1, "requestId": 701})
	for _, p := range []playerConn{host, ally} {
		msg := p.next()
		if msg.Type != "state" || msg.State.Units[0].Stance != "" || len(msg.State.Units[0].Path) != 1 {
			t.Fatal("order did not clear digging before receipt")
		}
	}
	host.receipt(701, "")
	model := engine.New(scenario)
	host.send(request{"type": "order", "unitId": "b", "target": -8, "requestId": 702})
	host.receipt(702, model.Order("blue", "b", -8).Error())
	host.send(request{"type": "tactic", "unitId": "b", "action": "scout", "target": -1, "requestId": 703})
	host.receipt(703, model.Tactic("blue", "b", "scout", -1).Error())
	for _, id := range []string{"r", "missing"} {
		host.send(request{"type": "tactic", "unitId": id, "action": "dig", "target": -1, "side": "red", "requestId": 704})
		host.receipt(704, model.Tactic("blue", "missing", "dig", -1).Error())
	}
	host.send(request{"type": "tactic", "unitId": "b", "action": "dig", "requestId": 705})
	host.receipt(705, "invalid request")
	for _, id := range []any{"12", 1.25, nil, true} {
		host.send(request{"type": "order", "unitId": "b", "target": -1, "requestId": id})
		host.receipt(0, "invalid request")
	}
	host.send(request{"type": "order", "unitId": "b", "target": -1, "requestId": 0})
	host.send(request{"type": "tactic", "unitId": "b", "action": "dig", "target": -1})
	host.send(request{"type": "tactic", "unitId": "b", "action": "cancel", "target": -1, "requestId": -9})
	for _, stance := range []string{"", "dig", ""} {
		if m := host.next(); m.Type != "state" || m.State.Units[0].Stance != stance {
			t.Fatal("unexpected legacy response")
		}
	}
	host.receipt(-9, "")
}

func TestScoutVisibilityAndRecovery(t *testing.T) {
	dir := t.TempDir()
	scenario := customScenario()
	scenario.Units[0].Kind = "cavalry"
	scenario.Units[1].At = 4
	scenario.Units[1].ID = "hidden-red-field-unit"
	scenario.Units[1].Name = "红方独有番号"
	game := startGame(t, dir)
	blue, red := game.connect(t), game.connect(t)
	bw, first := blue.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": scenario})
	rw, _ := red.enter(request{"type": "join", "name": "乙", "side": "red", "code": bw.Code})
	if first.State.Visible[4] || len(first.State.Units) != 1 {
		t.Fatal("enemy visible before scouting")
	}
	blue.next()
	red.send(request{"type": "tactic", "action": "dig", "unitId": scenario.Units[1].ID, "target": -1, "requestId": 2})
	if m := red.next(); m.Type != "state" || m.State.Units[0].Stance != "dig" {
		t.Fatal("missing red order")
	}
	red.receipt(2, "")
	blue.send(request{"type": "tactic", "action": "scout", "unitId": "b", "target": -1, "requestId": 1})
	scout := blue.next()
	if scout.Type != "state" || !scout.State.Visible[4] || len(scout.State.Units) != 2 {
		t.Fatal("scout did not reveal contact or enemy order caused a broadcast")
	}
	blue.receipt(1, "")
	own, enemy := scout.State.Units[0], scout.State.Units[1]
	if own.Supply != 85 || own.Until != 45 || own.ReadyAt != 90 || enemy.At != 4 || enemy.Kind != "infantry" || enemy.HP != 100 ||
		enemy.ID == scenario.Units[1].ID || enemy.Name != "" || enemy.Stance != "" || enemy.Morale != 0 || enemy.Supply != 0 || len(enemy.Path) != 0 {
		t.Fatal("incorrect scout cost or exposed enemy details")
	}
	for _, event := range scout.State.Events {
		if strings.Contains(event.Text, scenario.Units[1].Name) {
			t.Fatal("enemy report disclosed")
		}
	}
	blue.send(request{"type": "tactic", "action": "cancel", "unitId": "b", "target": -1, "requestId": 3})
	lost := blue.next()
	if lost.Type != "state" || lost.State.Visible[4] || len(lost.State.Units) != 1 || len(lost.State.Contacts) != 1 || lost.State.Contacts[0].At != 4 {
		t.Fatal("missing stale contact")
	}
	blue.receipt(3, "")
	blue.send(request{"type": "speed", "speed": 0})
	blue.next()
	other := red.next()
	if other.Type != "state" || len(other.State.Units) != 1 || len(other.State.Contacts) != 0 || other.State.Units[0].Stance != "dig" {
		t.Fatal("blue observation leaked to red")
	}
	game.stop()
	game = startGame(t, dir)
	_, restored := game.connect(t).enter(request{"type": "resume", "token": bw.Token, "code": bw.Code, "side": "red"})
	_, enemyRestored := game.connect(t).enter(request{"type": "resume", "token": rw.Token, "code": rw.Code, "side": "blue"})
	if !reflect.DeepEqual(restored.State, lost.State) || !reflect.DeepEqual(enemyRestored.State, other.State) {
		t.Fatal("side-specific history changed on resume")
	}
}

func TestBarrageEightSpeedAndWithdrawal(t *testing.T) {
	game := startGame(t, t.TempDir())
	scenario := customScenario()
	scenario.Units[0].At = 3
	scenario.Units[0].Kind = "artillery"
	host := game.connect(t)
	host.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": scenario})
	host.send(request{"type": "tactic", "unitId": "b", "action": "barrage", "target": 0, "requestId": 1})
	m := host.next()
	if m.Type != "state" || m.State.Units[0].Stance != "barrage" || m.State.Units[0].Aim != 0 || m.State.Units[0].Supply != 75 || m.State.Units[0].Until != 8 {
		t.Fatal("unexpected barrage state")
	}
	host.receipt(1, "")
	host.send(request{"type": "speed", "speed": 8})
	if m := host.next(); m.Type != "state" || m.Speed != 8 || m.State.Minute != 0 {
		t.Fatal("speed advanced on request")
	}
	if m := host.next(); m.Type != "state" || m.State.Minute != 8 || m.State.Units[0].Stance != "" {
		t.Fatal("barrage did not resolve at minute eight")
	}
	host.send(request{"type": "speed", "speed": 0})
	host.until(func(m reply) bool { return m.Type == "state" && m.Speed == 0 })
	host.send(request{"type": "tactic", "unitId": "b", "action": "withdraw", "target": 2, "requestId": 2})
	if m := host.next(); m.Type != "state" || m.State.Units[0].Stance != "withdraw" || m.State.Units[0].Aim != 2 {
		t.Fatal("withdrawal not applied")
	}
	host.receipt(2, "")
}
