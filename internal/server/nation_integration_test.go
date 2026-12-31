package server_test

import (
	"slices"
	"testing"
	"time"

	"wargame/internal/engine"
)

// 两国在同一阵营且各有城镇，避免把敌我限制误当作国别限制。
func nationScenario(marked bool) engine.Scenario {
	m := engine.Scenario{Name: "东线分国验证", Theater: "east", VictoryTarget: 3, Width: 16, Height: 8, Cells: make([]engine.Cell, 128)}
	for i := range m.Cells {
		m.Cells[i].Terrain = "plain"
	}
	for i, nation := range []string{"germany", "austria", "russia"} {
		side := "red"
		if i == 2 {
			side = "blue"
		}
		if !marked {
			nation = ""
		}
		at := []int{17, 81, 62}[i]
		m.Cells[at] = engine.Cell{Terrain: "town", Objective: true, Owner: side, Nation: nation, Name: []string{"甲城", "乙城", "丙城"}[i]}
		id := []string{"de", "at", "ru"}[i]
		m.Units = append(m.Units, engine.Unit{ID: id, Name: id, Kind: "infantry", At: at, Side: side, Nation: nation, HP: 100, Morale: 100, Supply: 100})
	}
	m.Cells[56] = engine.Cell{Terrain: "town", Objective: true}
	return m
}

// 通用协议夹具不解析公开国家字段，这里直接检查线上席位数据。
func nationEnter(t *testing.T, p playerConn, req request, want string) reply {
	t.Helper()
	p.send(req)
	w := p.next()
	if w.Type != "welcome" || w.ID == "" || w.Token == "" {
		t.Fatalf("Expected welcome, got %s %s", w.Type, w.Message)
	}
	var view struct {
		Type    string
		Players []struct{ ID, Nation string }
		State   *engine.State
	}
	if err := p.SetReadDeadline(time.Now().Add(4 * time.Second)); err != nil {
		t.Fatal(err)
	}
	if err := p.ReadJSON(&view); err != nil {
		t.Fatal(err)
	}
	if view.Type != "state" || view.State == nil {
		t.Fatal("Missing nation state")
	}
	for _, seat := range view.Players {
		if seat.ID == w.ID {
			if seat.Nation != want {
				t.Fatalf("Seat nation %q, want %q", seat.Nation, want)
			}
			return w
		}
	}
	t.Fatal("Missing public seat")
	return reply{}
}

func TestNationWSAuthority(t *testing.T) {
	game := startGame(t, t.TempDir())
	m := nationScenario(true)
	create := request{"type": "create", "name": "First", "side": "red", "scenario": m}
	noNation := game.connect(t)
	noNation.send(create)
	noNation.expectError("invalid nation")
	create["nation"] = "germany"
	de := game.connect(t)
	w := nationEnter(t, de, create, "germany")
	for _, pair := range [][2]string{{"red", ""}, {"red", "russia"}, {"blue", "austria"}} {
		p := game.connect(t)
		p.send(request{"type": "join", "code": w.Code, "name": "Invalid", "side": pair[0], "nation": pair[1]})
		p.expectError("invalid nation")
	}
	at := game.connect(t)
	nationEnter(t, at, request{"type": "join", "code": w.Code, "side": "red", "nation": "austria", "name": "Second"}, "austria")
	if got := de.next(); got.Type != "state" || len(got.Players) != 2 {
		t.Fatal("Rejected join changed seats")
	}
	ru := game.connect(t)
	nationEnter(t, ru, request{"type": "join", "code": w.Code, "side": "blue", "name": "Third"}, "russia")
	de.next()
	at.next()
	move := func(id int, u string, dest int) request {
		return request{"type": "order", "unitId": u, "target": dest, "requestId": id}
	}
	deny := func(p playerConn, cmd request) {
		t.Helper()
		p.send(cmd)
		got := p.next()
		if got.Type != "error" || got.RequestID != cmd["requestId"] || got.Message != "Not your nation" {
			t.Fatalf("Expected private rejection for %v, got %s", cmd["requestId"], got.Type)
		}
		t.Logf("Rejected %v: %s", cmd["requestId"], got.Message)
	}
	deny(de, move(1, "at", 82))
	deny(at, move(2, "de", 18))
	deny(ru, move(3, "de", 18))
	deny(de, townOrder(4, 81, "recruit"))
	deny(at, townOrder(5, 17, "recruit"))
	deny(de, request{"type": "army", "armyId": 1, "action": "form", "unitIds": []string{"de", "at"}, "requestId": 6})
	deny(de, request{"type": "army", "armyId": 0, "action": "preview-march", "target": 39, "unitIds": []string{"de", "at"}, "requestId": 7})
	s := de.accepted(move(8, "de", 18))
	at.next()
	if len(s.Musters) != 0 || len(s.Armies) != 0 || s.Cells[81].Nation != "austria" {
		t.Fatal("Rejected command changed state")
	}
	find := func(s *engine.State, id string) engine.Unit {
		i := slices.IndexFunc(s.Units, func(u engine.Unit) bool { return u.ID == id })
		if i < 0 {
			t.Fatalf("Missing unit %s", id)
		}
		return s.Units[i]
	}
	if u := find(s, "at"); u.Nation != "austria" || len(u.Path) != 0 {
		t.Fatal("Austrian order changed")
	}
	s = at.accepted(move(9, "at", 82))
	de.next()
	if !slices.Equal(find(s, "de").Path, []int{18}) || !slices.Equal(find(s, "at").Path, []int{82}) {
		t.Fatal("Allied routes not preserved")
	}
	ru.accepted(move(10, "ru", 61))
	s = de.accepted(townOrder(11, 17, "recruit"))
	at.next()
	if len(s.Musters) != 1 || s.Musters[0].Nation != "germany" {
		t.Fatal("Wrong recruitment nation")
	}
	// 只传军号也必须按真实成员鉴权，不能靠省略部队列表解散盟军。
	de.accepted(request{"type": "army", "action": "form", "armyId": 1, "unitIds": []string{"de"}, "requestId": 14})
	at.next()
	deny(at, request{"type": "army", "action": "disband", "armyId": 1, "requestId": 15})
	de.accepted(request{"type": "army", "action": "disband", "armyId": 1, "requestId": 16})
	at.next()
	// 新连接替换原连接，凭据只能恢复原来的国家权限。
	back := game.connect(t)
	restored := nationEnter(t, back, request{"type": "resume", "code": w.Code, "token": w.Token}, "germany")
	if restored.ID != w.ID {
		t.Fatal("Changed seat on resume")
	}
	deny(back, move(12, "at", 83))
	back.accepted(move(13, "de", 19))
}

func TestNationWSLegacyEast(t *testing.T) {
	game := startGame(t, t.TempDir())
	p := game.connect(t)
	nationEnter(t, p, request{"type": "create", "name": "Legacy", "side": "red", "scenario": nationScenario(false)}, "")
	p.accepted(request{"type": "order", "unitId": "de", "target": 18, "requestId": 1})
	p.accepted(request{"type": "order", "unitId": "at", "target": 82, "requestId": 2})
}
