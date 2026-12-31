package server_test

import (
	"bytes"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"wargame/internal/engine"
)

func weightedScenario() engine.Scenario {
	m := customScenario()
	m.Theater, m.VictoryTarget = "east", 6
	m.Cells[0] = engine.Cell{Terrain: "town", Objective: true, Owner: "blue", HQ: "blue", VP: 5}
	m.Cells[7] = engine.Cell{Terrain: "town", Objective: true, Owner: "red", HQ: "red", VP: 5}
	m.Cells[40] = engine.Cell{Terrain: "river", Sea: true}
	return m
}

func ballot(id int, action string) request {
	return request{"type": "surrender", "requestId": id, "action": action}
}

func (p playerConn) votes(ids ...string) reply {
	p.test.Helper()
	msg := p.next()
	if msg.Type != "state" || msg.Rules != 6 || !slices.Equal(msg.SurrenderVotes, ids) {
		p.test.Fatalf("unexpected ballot view: %s %s rules=%d votes=%v", msg.Type, msg.Message, msg.Rules, msg.SurrenderVotes)
	}
	return msg
}

func TestSurrenderRulesAndSolo(t *testing.T) {
	game := startGame(t, t.TempDir())
	old := game.connect(t)
	_, original := old.enter(request{"type": "create", "name": "甲", "side": "blue", "solo": true, "scenario": customScenario()})
	if original.Rules != 5 || original.SurrenderVotes != nil {
		t.Fatal("legacy protocol changed")
	}
	old.send(ballot(1, "vote"))
	endOld := old.next()
	old.receipt(1, "")
	if endOld.Type != "state" || endOld.Rules != 5 || endOld.State.Winner != "red" || endOld.State.Surrendered != "blue" {
		t.Fatal("Missing surrender on unweighted map")
	}
	p := game.connect(t)
	m := weightedScenario()
	m.Theater = ""
	_, start := p.enter(request{"type": "create", "name": "乙", "side": "red", "solo": true, "scenario": m})
	if start.Rules != 6 || start.State.VictoryTarget != 6 || start.State.Cells[7].HQ != "red" || !start.State.Cells[40].Sea {
		t.Fatal("weighted custom map lost rules or geography")
	}
	for _, req := range []request{ballot(0, "vote"), {"type": "surrender", "action": "vote"}, ballot(-1, "vote"), ballot(2, "confirm"), ballot(3, "")} {
		p.send(req)
		id, _ := req["requestId"].(int)
		p.receipt(id, "invalid request")
	}
	p.send(ballot(4, "withdraw"))
	p.receipt(4, "not voted")
	req := ballot(5, "vote")
	req["side"] = "blue"
	p.send(req)
	end := p.votes()
	p.receipt(5, "")
	if end.State.Winner != "blue" || end.State.Surrendered != "red" || end.Speed != 0 {
		t.Fatal("solo surrender did not use seat side")
	}
	p.send(ballot(6, "vote"))
	p.receipt(6, "game over")
}

func TestSurrenderTeamPrivacyAndRestore(t *testing.T) {
	dir := t.TempDir()
	game := startGame(t, dir)
	host, ally, red := game.connect(t), game.connect(t), game.connect(t)
	h, _ := host.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": weightedScenario()})
	host.send(ballot(1, "vote"))
	host.receipt(1, "opponent required")
	a, _ := ally.enter(request{"type": "join", "name": "乙", "side": "blue", "code": h.Code})
	host.votes()
	r, _ := red.enter(request{"type": "join", "name": "丙", "side": "red", "code": h.Code})
	host.votes()
	ally.votes()

	// 玩家只能投自己的票。控速帧用来检查对方队列里没有多出的投票消息。
	req := ballot(2, "vote")
	req["side"], req["id"] = "red", h.ID
	ally.send(req)
	host.votes(a.ID)
	ally.votes(a.ID)
	ally.receipt(2, "")
	ally.send(ballot(3, "vote"))
	ally.receipt(3, "already voted")
	host.send(ballot(4, "withdraw"))
	host.receipt(4, "not voted")
	host.send(request{"type": "speed", "speed": 0})
	host.votes(a.ID)
	ally.votes(a.ID)
	red.votes()
	ally.send(ballot(5, "withdraw"))
	host.votes()
	ally.votes()
	ally.receipt(5, "")
	host.send(ballot(2, "vote"))
	host.votes(h.ID)
	ally.votes(h.ID)
	host.receipt(2, "")
	ally.send(ballot(6, "vote"))
	for _, p := range []playerConn{host, ally, red} {
		end := p.votes()
		if end.State.Surrendered != "blue" || end.State.Winner != "red" || end.Speed != 0 || end.State.Theater != "east" ||
			!slices.ContainsFunc(end.State.Events, func(e engine.Event) bool { return strings.Contains(e.Text, "投降") }) {
			t.Fatal("missing final result or surrender event")
		}
	}
	ally.receipt(6, "")
	// 在断开连接之前核对投降回执已经对应一份完整存档。
	data, err := os.ReadFile(filepath.Join(dir, h.Code+".json"))
	if err != nil || !bytes.Contains(data, []byte(`"surrendered":"blue"`)) || bytes.Contains(data, []byte("surrenderVotes")) {
		t.Fatalf("surrender not committed before receipt: %v", err)
	}
	game.stop()
	restarted := startGame(t, dir)
	back := restarted.connect(t)
	_, final := back.enter(request{"type": "resume", "code": h.Code, "token": r.Token})
	if final.Rules != 6 || final.State.Winner != "red" || final.State.Surrendered != "blue" || final.Speed != 0 || final.SurrenderVotes != nil {
		t.Fatal("lost terminal state after restart")
	}
	back.send(ballot(7, "withdraw"))
	back.receipt(7, "game over")
}

func TestSurrenderMembershipAndPendingRestart(t *testing.T) {
	dir := t.TempDir()
	game := startGame(t, dir)
	host, ally, red := game.connect(t), game.connect(t), game.connect(t)
	h, _ := host.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": weightedScenario()})
	a, _ := ally.enter(request{"type": "join", "name": "乙", "side": "blue", "code": h.Code})
	host.votes()
	red.enter(request{"type": "join", "name": "丙", "side": "red", "code": h.Code})
	host.votes()
	ally.votes()
	cast := func(id int, peers ...playerConn) {
		t.Helper()
		host.send(ballot(id, "vote"))
		if m := host.votes(h.ID); m.State.Winner != "" {
			t.Fatal("vote bypassed a retained seat")
		}
		host.receipt(id, "")
		for _, peer := range peers {
			peer.votes(h.ID)
		}
	}
	cast(1, ally)
	if err := ally.Close(); err != nil {
		t.Fatal(err)
	}
	host.votes()
	red.votes()
	cast(2)
	// 离线者仍占席。重连未增减席位，新连接能看到断线后队友重新投的票。
	back := game.connect(t)
	_, pending := back.enter(request{"type": "resume", "code": h.Code, "token": a.Token})
	if !slices.Equal(pending.SurrenderVotes, []string{h.ID}) {
		t.Fatal("reconnect lost teammate vote")
	}
	host.votes(h.ID)
	red.votes()
	replacement := game.connect(t)
	_, reset := replacement.enter(request{"type": "resume", "code": h.Code, "token": a.Token})
	if reset.SurrenderVotes != nil {
		t.Fatal("replacement retained votes")
	}
	back.expectError("session replaced")
	host.votes()
	red.votes()
	cast(3, replacement)
	guest := game.connect(t)
	guest.enter(request{"type": "join", "name": "丁", "side": "blue", "code": h.Code})
	host.votes()
	replacement.votes()
	red.votes()
	cast(4, replacement, guest)
	guest.send(request{"type": "leave"})
	guest.untilClose()
	host.votes()
	replacement.votes()
	red.votes()
	cast(5, replacement)
	// 敌方阵容变化不能清空己方表决。此时入房还会写盘，检查票不会随存档恢复。
	other := game.connect(t)
	_, joined := other.enter(request{"type": "join", "name": "戊", "side": "red", "code": h.Code})
	if joined.SurrenderVotes != nil {
		t.Fatal("new opponent saw votes")
	}
	host.votes(h.ID)
	replacement.votes(h.ID)
	red.votes()
	game.stop()
	restarted := startGame(t, dir)
	fresh := restarted.connect(t)
	_, restored := fresh.enter(request{"type": "resume", "code": h.Code, "token": a.Token})
	if restored.SurrenderVotes != nil || restored.Speed != 0 || restored.State.Winner != "" {
		t.Fatal("pending ballot persisted across restart")
	}
	fresh.send(ballot(6, "vote"))
	fresh.votes(a.ID)
	fresh.receipt(6, "")
}
