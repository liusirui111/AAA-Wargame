package server_test

import (
	"bytes"
	"encoding/json"
	"fmt"

	"testing"
	"time"
)

// 直接检查网络包，不能让旧客户端忽略未知字段而掩盖泄漏。
func readCommandReports(t *testing.T, p playerConn, winner string, expected ...string) {
	t.Helper()
	if err := p.SetReadDeadline(time.Now().Add(3 * time.Second)); err != nil {
		t.Fatal(err)
	}
	_, data, err := p.ReadMessage()
	if err != nil {
		t.Fatal(err)
	}
	var packet struct {
		Type  string
		State struct {
			Winner         string
			Minute         int
			CommandReports []map[string]any
		}
	}
	if err = json.Unmarshal(data, &packet); err != nil {
		t.Fatal(err)
	}
	if packet.Type != "state" || packet.State.Winner != winner || len(packet.State.CommandReports) != len(expected) {
		t.Fatalf("Unexpected packet %q winner %q report count %d, expected %d", packet.Type, packet.State.Winner, len(packet.State.CommandReports), len(expected))
	}
	if len(expected) == 0 && bytes.Contains(data, []byte(`"commandReports"`)) {
		t.Fatal("Empty command log exposed")
	}
	for _, key := range []string{"requestId", "audience", "token", "digest", "appliedUnits"} {
		if bytes.Contains(data, []byte(`"`+key+`":`)) {
			t.Fatal("Private field on broadcast", key)
		}
	}
	for i, entry := range packet.State.CommandReports {
		text, ok := entry["text"].(string)
		if !ok || len(entry) != 3 || entry["minute"] != float64(0) || fmt.Sprint(entry["at"], " ", text) != expected[i] {
			t.Fatalf("Unexpected report %d: %v", i, entry)
		}
	}
}

func TestCommandReportsWire(t *testing.T) {
	game := startGame(t, t.TempDir())
	host, ally, enemy, other := game.connect(t), game.connect(t), game.connect(t), game.connect(t)
	s := customScenario()
	s.VictoryTarget = 2
	s.Cells[27].Owner = "blue"
	s.Cells[28] = s.Cells[27]
	s.Cells[28].Owner = "red"
	s.Cells[2].Terrain = "river"
	s.Cells[2].Sea = true
	s.Cells[3].Terrain = "bridge"
	hw, _ := host.enter(request{"type": "create", "name": "  甲  ", "side": "blue", "scenario": s})
	ally.enter(request{"type": "join", "code": hw.Code, "name": "乙", "side": "blue"})
	readCommandReports(t, host, "")
	enemy.enter(request{"type": "join", "code": hw.Code, "name": "丙", "side": "red"})
	readCommandReports(t, host, "")
	readCommandReports(t, ally, "")
	other.enter(request{"type": "join", "code": hw.Code, "name": "丁", "side": "red"})
	readCommandReports(t, host, "")
	readCommandReports(t, ally, "")
	readCommandReports(t, enemy, "")
	var blue, red []string
	issue := func(p, q playerConn, log *[]string, req request, text string) {
		t.Helper()
		req["type"] = "army"
		req["armyId"] = 1
		p.send(req)
		if text != "" {
			*log = append(*log, text)
		}
		readCommandReports(t, p, "", (*log)...)
		readCommandReports(t, q, "", (*log)...)
		if id, ok := req["requestId"].(int); ok && id > 0 {
			p.receipt(id, "")
		}
	}
	issue(host, ally, &blue, request{"action": "defend", "side": "red", "name": "伪造", "unitIds": []string{"b"}, "line": []int{0, 1}, "requestId": 1}, "0 指挥官「甲」为第1集团军绘制防线。")
	ally.send(request{"type": "army", "armyId": 1, "action": "attack", "line": []int{2}, "requestId": 2})
	ally.receipt(2, "Invalid line")
	issue(ally, host, &blue, request{"action": "pause", "requestId": 1}, "0 指挥官「乙」为第1集团军暂停计划。")
	issue(host, ally, &blue, request{"action": "resume", "requestId": 3}, "")
	issue(host, ally, &blue, request{"action": "attack", "line": []int{2, 3, 4}}, "3 指挥官「甲」为第1集团军绘制进攻线。")
	issue(ally, host, &blue, request{"action": "queue-defend", "line": []int{6}, "requestId": 4}, "6 指挥官「乙」为第1集团军追加防线。")
	issue(host, ally, &blue, request{"action": "queue-attack", "line": []int{4}, "requestId": 5}, "4 指挥官「甲」为第1集团军追加进攻线。")
	issue(host, ally, &blue, request{"action": "pause", "requestId": 6}, "3 指挥官「甲」为第1集团军暂停计划。")
	// 双方使用同军号、同回执号。任何多余包都会破坏下一次严格的收包顺序。
	issue(enemy, other, &red, request{"action": "attack", "unitIds": []string{"r"}, "line": []int{7}, "requestId": 1}, "7 指挥官「丙」为第1集团军绘制进攻线。")
	host.send(request{"type": "surrender", "action": "vote", "requestId": 7})
	readCommandReports(t, host, "", blue...)
	readCommandReports(t, ally, "", blue...)
	host.receipt(7, "")
	ally.send(request{"type": "surrender", "action": "vote", "requestId": 8})
	readCommandReports(t, host, "red", blue...)
	readCommandReports(t, ally, "red", blue...)
	ally.receipt(8, "")
	readCommandReports(t, enemy, "red", red...)
	readCommandReports(t, other, "red", red...)
	host.send(request{"type": "army", "action": "pause", "armyId": 1, "requestId": 9})
	host.receipt(9, "game over")
	// 同名新开房间，使用新连接读取首帧。
	fresh := game.connect(t)
	fresh.send(request{"type": "create", "name": "甲", "side": "blue", "scenario": s})
	w := fresh.next()
	if w.Type != "welcome" || w.Code == hw.Code {
		t.Fatal("Missing separate room")
	}
	readCommandReports(t, fresh, "")
}

func TestCommandReportsResumeAndSolo(t *testing.T) {
	game := startGame(t, t.TempDir())
	for _, solo := range []bool{false, true} {
		first, next := game.connect(t), game.connect(t)
		w, _ := first.enter(request{"type": "create", "side": "blue", "name": "甲", "solo": solo, "scenario": customScenario()})
		w2, state := next.enter(request{"type": "resume", "code": w.Code, "token": w.Token})
		if w.ID != w2.ID || len(state.Players) != 1 {
			t.Fatal("Duplicated seat")
		}
		first.expectError("session replaced")
		next.send(request{"type": "army", "action": "defend", "armyId": 1, "unitIds": []string{"b"}, "line": []int{0}, "requestId": 1})
		readCommandReports(t, next, "")
		next.receipt(1, "")
		if solo {
			continue
		}
		ally := game.connect(t)
		twin, _ := ally.enter(request{"type": "join", "code": w.Code, "side": "blue", "name": "甲"})
		if twin.ID == w.ID {
			t.Fatal("Expected distinct seats")
		}
		readCommandReports(t, next, "")
		next.send(request{"type": "army", "action": "pause", "armyId": 1, "requestId": 2})
		const text = "0 指挥官「甲」为第1集团军暂停计划。"
		readCommandReports(t, next, "", text)
		next.receipt(2, "")
		readCommandReports(t, ally, "", text)
		if err := ally.Close(); err != nil {
			t.Fatal(err)
		}
		readCommandReports(t, next, "", text)
		next.send(request{"type": "army", "action": "attack", "armyId": 1, "line": []int{1}, "requestId": 3})
		readCommandReports(t, next, "", text)
		next.receipt(3, "")
	}
}
