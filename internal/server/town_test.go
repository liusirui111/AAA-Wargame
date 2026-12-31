package server_test

import (
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"testing"

	"wargame/internal/engine"
)

func townOrder(id, at int, action string) request {
	return request{"type": "tactic", "unitId": "town", "target": at, "action": action, "requestId": id}
}

// 两席复用相同的请求编号。任一方多收到对方的广播，下一次回执或快照检查就会失败。
func checkTownOpening(t *testing.T, create request, cities [2][3]string) {
	t.Helper()
	game := startGame(t, t.TempDir())
	blue, red := game.connect(t), game.connect(t)
	w, opening := blue.enter(create)
	join := request{"type": "join", "code": w.Code, "name": "乙", "side": "red"}
	if opening.State.NationsEnabled() {
		join["nation"] = "germany"
	}
	_, other := red.enter(join)
	blue.next()
	for i, player := range []playerConn{blue, red} {
		side := []string{"blue", "red"}[i]
		state := []*engine.State{opening.State, other.State}[i]
		var at [3]int
		for j, name := range cities[i] {
			if name == "" {
				continue
			}
			at[j] = slices.IndexFunc(state.Cells, func(c engine.Cell) bool {
				return c.Name == name && c.Owner == side && c.Terrain == "town" && c.Objective
			})
			if at[j] < 0 || state.Theater != "east" && state.Cells[at[j]].TownLevel != j+1 {
				t.Fatalf("invalid starting town %q for %s at tier %d", name, side, j+1)
			}
		}
		if cities[i][0] != "" {
			player.send(townOrder(1, at[0], "recruit-cavalry"))
			player.receipt(1, "Town level too low")
		}
		player.send(townOrder(2, at[1], "recruit-artillery"))
		player.receipt(2, "Town level too low")
		player.accepted(townOrder(3, at[1], "recruit-cavalry"))
		got := player.accepted(townOrder(4, at[2], "recruit-artillery"))
		want := []engine.Muster{
			{Side: side, At: at[1], Kind: "cavalry", Until: 60, ReadyAt: 180},
			{Side: side, At: at[2], Kind: "artillery", Until: 90, ReadyAt: 180},
		}
		if opening.State.NationsEnabled() {
			for j := range want {
				want[j].Nation = []string{"russia", "germany"}[i]
			}
		}
		if !slices.Equal(got.Musters, want) {
			t.Fatalf("unexpected %s training queue: %+v", side, got.Musters)
		}
	}
	blue.send(request{"type": "speed", "speed": 1})
	for _, p := range []playerConn{blue, red} {
		if got := p.next(); got.Type != "state" || got.Speed != 1 {
			t.Fatal("unexpected opposing recruitment broadcast")
		}
	}
}

func TestTownDefaultOpening(t *testing.T) {
	checkTownOpening(t, request{"type": "create", "name": "甲", "side": "blue"}, [2][3]string{
		{"", "蒙米拉伊", "莫城"}, {"", "利济", "蒂耶里堡"},
	})
}

// 沿用引擎的大图联调开关，直接传入前端生成的两张原图，常规测试不依赖前端环境。
func TestTownCampaignOpenings(t *testing.T) {
	if os.Getenv("WARGAME_AI_GRAND") != "1" {
		t.Skip("Campaign integration requires WARGAME_AI_GRAND=1 and Node 24")
	}
	for _, tc := range []struct {
		module, export string
		cities         [2][3]string
	}{
		{"grand", "grandCampaign", [2][3]string{{"克雷西", "拉尼", "库洛米耶"}, {"贝茨", "沙蒂永", "维莱科特雷"}}},
		{"east", "easternFront", [2][3]string{{"科韦利", "里加", "维尔纳"}, {"贡宾嫩", "因斯特堡", "柯尼斯堡"}}},
	} {
		t.Run(tc.module, func(t *testing.T) {
			cmd := exec.Command("node", "--experimental-strip-types", "--input-type=module", "-e",
				"const m = await import('./'+process.argv[1]+'.ts'); process.stdout.write(JSON.stringify(m[process.argv[2]]))", tc.module, tc.export)
			cmd.Dir = filepath.Join("..", "..", "web", "src")
			raw, err := cmd.Output()
			if err != nil {
				t.Fatal(err)
			}
			checkTownOpening(t, request{"type": "create", "name": "甲", "side": "blue", "scenario": json.RawMessage(raw)}, tc.cities)
		})
	}
}

func TestTownAuthorityAndLevelOverride(t *testing.T) {
	m := weightedScenario()
	m.Cells[0].TownLevel = 1
	m.Cells[27] = engine.Cell{Terrain: "bridge", Objective: true, Owner: "blue"}
	m.VictoryTarget = 7
	game := startGame(t, t.TempDir())
	host := game.connect(t)
	host.enter(request{"type": "create", "name": "甲", "side": "blue", "solo": true, "scenario": m})
	host.send(townOrder(1, 0, "recruit-cavalry"))
	host.receipt(1, "Town level too low")
	host.send(townOrder(2, 7, "recruit-artillery"))
	host.receipt(2, "Not your town")
	host.send(townOrder(3, 27, "recruit"))
	host.receipt(3, "Not your town")
	host.send(townOrder(4, 0, "recruit"))
	if got := host.next(); got.Type != "state" || len(got.State.Musters) != 1 || got.State.Musters[0].Until != 45 {
		t.Fatal("infantry training missing at level one headquarters")
	}
	host.receipt(4, "")
}

func TestTownTrainingRestartAndDeployment(t *testing.T) {
	m := customScenario()
	m.Cells[8] = engine.Cell{Terrain: "town", Objective: true, Owner: "blue"}
	m.Cells[16] = engine.Cell{Terrain: "town", Objective: true, Owner: "blue", TownLevel: 2}
	m.Cells[15] = engine.Cell{Terrain: "town", Objective: true, Owner: "red", TownLevel: 3}
	dir := t.TempDir()
	game := startGame(t, dir)
	blue, red, ally := game.connect(t), game.connect(t), game.connect(t)
	bw, _ := blue.enter(request{"type": "create", "name": "甲", "side": "blue", "scenario": m})
	rw, _ := red.enter(request{"type": "join", "code": bw.Code, "name": "乙", "side": "red"})
	blue.next()
	ally.enter(request{"type": "join", "code": bw.Code, "name": "丙", "side": "blue"})
	blue.next()
	red.next()
	blue.accepted(townOrder(1, 8, "recruit"), ally)
	b := ally.accepted(townOrder(2, 16, "recruit-cavalry"), blue)
	r := red.accepted(townOrder(1, 15, "recruit-artillery"))
	blue.send(townOrder(3, 16, "recruit"))
	blue.receipt(3, "Town already recruiting")
	game.stop()

	// 旧步兵记录不带兵种，骑炮记录需要在读档后保留各自的完训时刻。
	raw, err := os.ReadFile(filepath.Join(dir, bw.Code+".json"))
	if err != nil {
		t.Fatal(err)
	}
	var saved struct {
		State struct{ Musters []map[string]any }
	}
	if err := json.Unmarshal(raw, &saved); err != nil || len(saved.State.Musters) != 3 {
		t.Fatalf("invalid training save: %v", err)
	}
	if _, ok := saved.State.Musters[0]["kind"]; ok {
		t.Fatal("legacy infantry kind must be omitted")
	}
	game = startGame(t, dir)
	blue, red = game.connect(t), game.connect(t)
	_, bs := blue.enter(request{"type": "resume", "code": bw.Code, "token": bw.Token})
	_, rs := red.enter(request{"type": "resume", "code": rw.Code, "token": rw.Token})
	blue.next()
	if bs.Speed != 0 || !slices.Equal(bs.State.Musters, b.Musters) || !slices.Equal(rs.State.Musters, r.Musters) {
		t.Fatal("restart changed private training queues")
	}
	blue.accepted(request{"type": "speed", "speed": 15})
	red.next()
	for minute := 15; minute <= 90; minute += 15 {
		for i, p := range []playerConn{blue, red} {
			s := p.next()
			queue := [][]engine.Muster{b.Musters, r.Musters}[i]
			if s.Type != "state" || s.State.Minute != minute || len(s.State.Musters) != len(queue) {
				t.Fatalf("missing tick or training record at minute %d", minute)
			}
			for j, job := range s.State.Musters {
				kind := map[int]string{8: "infantry", 16: "cavalry", 15: "artillery"}[job.At]
				finished := minute >= map[int]int{8: 45, 16: 60, 15: 90}[job.At]
				deployed := slices.ContainsFunc(s.State.Units, func(u engine.Unit) bool {
					return u.Side == job.Side && u.At == job.At && u.Kind == kind
				})
				if job.At != queue[j].At || job.Side != queue[j].Side || job.ReadyAt != 180 || (job.Until == 0) != finished || deployed != finished {
					t.Fatalf("invalid %s deployment at minute %d: %+v", kind, minute, job)
				}
			}
		}
	}
	blue.send(request{"type": "speed", "speed": 0})
	for _, p := range []playerConn{blue, red} {
		p.until(func(msg reply) bool { return msg.Type == "state" && msg.Speed == 0 })
	}
	red.send(townOrder(4, 15, "recruit-cavalry"))
	red.receipt(4, "Town on cooldown")
}
