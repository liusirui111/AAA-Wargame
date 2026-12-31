package server_test

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"wargame/internal/engine"
)

func (game localGame) preview(t *testing.T, query, origin string, status int) request {
	t.Helper()
	req, err := http.NewRequest(http.MethodGet, game.URL+"/api/room-rules?"+query, nil)
	if err != nil {
		t.Fatal(err)
	}
	if origin != "" {
		req.Header.Set("Origin", origin)
	}
	res, err := game.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	body, err := io.ReadAll(res.Body)
	if err != nil || res.StatusCode != status || res.Header.Get("Cache-Control") != "no-store" || res.Header.Get("Content-Type") != "application/json" {
		t.Fatalf("unexpected preview response: %d %s %v", res.StatusCode, body, err)
	}
	var result request
	if err := json.Unmarshal(body, &result); err != nil {
		t.Fatal(err)
	}
	if status != http.StatusOK && (result["type"] != "error" || len(result) != 2 || result["message"] == nil) {
		t.Fatalf("invalid preview rejection: %s", body)
	}
	return result
}

func TestSettlementPreview(t *testing.T) {
	dir := t.TempDir()
	game := startGame(t, dir)
	for _, tc := range []struct {
		m       engine.Scenario
		options request
		want    string
	}{
		{customScenario(), nil, `{"rules":5,"scenarioName":"河谷","hasHeadquarters":false,"settlement":{"scoreTarget":0,"timeLimit":0,"holdMinutes":120}}`},
		{customScenario(), request{"scoreTarget": 1, "holdMinutes": 0}, `{"rules":5,"scenarioName":"河谷","hasHeadquarters":false,"settlement":{"scoreTarget":1,"timeLimit":0,"holdMinutes":0}}`},
		{weightedScenario(), nil, `{"nationsEnabled":false,"rules":6,"scenarioName":"河谷","victoryTarget":6,"hasHeadquarters":true,"settlement":{"scoreTarget":6,"timeLimit":0,"holdMinutes":0}}`},
		{weightedScenario(), request{"scoreTarget": 0, "timeLimit": 40}, `{"nationsEnabled":false,"rules":6,"scenarioName":"河谷","victoryTarget":6,"hasHeadquarters":true,"settlement":{"scoreTarget":0,"timeLimit":40,"holdMinutes":0}}`},
	} {
		host := game.connect(t)
		create := request{"type": "create", "name": "甲", "side": "blue", "scenario": tc.m}
		if tc.options != nil {
			create["settlement"] = tc.options
		}
		w, _ := host.enter(create)
		path := filepath.Join(dir, w.Code+".json")
		before, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		var want request
		if err := json.Unmarshal([]byte(tc.want), &want); err != nil {
			t.Fatal(err)
		}
		result := game.preview(t, "code=%20"+strings.ToLower(w.Code)+"%20", game.URL, 200)
		if !reflect.DeepEqual(result, want) {
			t.Fatalf("preview differs from public allowlist: %v", result)
		}
		after, err := os.ReadFile(path)
		if err != nil || !bytes.Equal(before, after) {
			t.Fatal("preview modified room save")
		}
		host.send(request{"type": "leave"})
		host.untilClose()
		game.preview(t, "code="+w.Code, "", 404)
	}
	one, _ := game.connect(t).enter(request{"type": "create", "name": "乙", "side": "red", "solo": true, "scenario": weightedScenario()})
	game.preview(t, "code="+one.Code, "", 404)
	for _, query := range []string{"", "code=ABC", "code=ABC01I", "code=ABCD23&code=ABC234", "code=ABC234&token=invalid"} {
		game.preview(t, query, "", 400)
	}
	game.preview(t, "code=ABC234", "https://wrong.invalid", 403)
}

func TestSettlementLockedRestartAndDraw(t *testing.T) {
	dir := t.TempDir()
	game := startGame(t, dir)
	p, q := game.connect(t), game.connect(t)
	options := request{"scoreTarget": 0, "timeLimit": 3}
	h, first := p.enter(request{"type": "create", "scenario": weightedScenario(), "name": "甲", "side": "blue", "settlement": options})
	locked := first.State.Settlement
	if locked == nil || locked.ScoreTarget == nil || *locked.ScoreTarget != 0 || locked.TimeLimit == nil || *locked.TimeLimit != 3 || first.Rules != 6 {
		t.Fatal("missing public custom settings")
	}
	q.send(request{"type": "join", "code": h.Code, "side": "red", "name": "乙", "settlement": request{"timeLimit": 1}})
	q.receipt(0, "settlement locked")
	q.send(request{"type": "resume", "code": h.Code, "token": h.Token, "settlement": nil})
	q.receipt(0, "settlement locked")
	_, joined := q.enter(request{"type": "join", "code": h.Code, "side": "red", "name": "乙"})
	if !reflect.DeepEqual(joined.State.Settlement, locked) || len(p.next().Players) != 2 {
		t.Fatal("join changed rules or seat count")
	}
	for _, player := range []playerConn{p, q} {
		player.send(request{"type": "settlement", "settlement": request{"timeLimit": 1}})
		player.receipt(0, "settlement locked")
	}
	p.send(request{"type": "speed", "speed": 8, "settlement": request{"scoreTarget": 8}})
	p.receipt(0, "settlement locked")
	game.stop()
	game = startGame(t, dir)
	resume := request{"type": "resume", "code": h.Code, "token": h.Token}
	back := game.connect(t)
	_, restored := back.enter(resume)
	if restored.Speed != 0 || restored.State.Minute != 0 || !reflect.DeepEqual(restored.State.Settlement, locked) {
		t.Fatal("lost paused rules after restart")
	}
	back.accepted(request{"type": "speed", "speed": 8})
	end := back.next()
	if end.Speed != 0 || end.State.Minute != 3 || end.State.Winner != "draw" || !reflect.DeepEqual(end.State.Settlement, locked) {
		t.Fatal("time limit overran or tie not resolved")
	}
	game.stop()
	game = startGame(t, dir)
	game.preview(t, "code="+h.Code, "", 200)
	_, final := game.connect(t).enter(resume)
	if final.State.Minute != 3 || final.State.Winner != "draw" || final.Speed != 0 || !reflect.DeepEqual(final.State.Settlement, locked) {
		t.Fatal("preview or restore changed completed game")
	}
}

func TestSettlementSoloAndSurrender(t *testing.T) {
	game := startGame(t, t.TempDir())
	p := game.connect(t)
	m := customScenario()
	m.Cells[27].Owner = "blue"
	_, start := p.enter(request{"type": "create", "solo": true, "scenario": m, "name": "甲", "side": "blue",
		"settlement": request{"holdMinutes": 2, "timeLimit": 4}})
	if start.Rules != 5 || start.State.HoldMinutes != 0 {
		t.Fatal("legacy scenario rules changed")
	}
	p.accepted(request{"type": "speed", "speed": 8})
	if end := p.next(); end.Speed != 0 || end.State.Winner != "blue" || end.State.Minute != 2 || end.State.HoldMinutes != 2 {
		t.Fatal("custom hold did not resolve before the match limit")
	}
	q := game.connect(t)
	q.enter(request{"type": "create", "solo": true, "scenario": weightedScenario(), "name": "乙", "side": "red",
		"settlement": request{"scoreTarget": 0, "timeLimit": 3}})
	end := q.accepted(ballot(1, "vote"))
	if end.Winner != "blue" || end.Surrendered != "red" || end.Minute != 0 || end.Settlement == nil {
		t.Fatal("custom score target changed surrender eligibility")
	}
}

func TestSettlementInvalidCreate(t *testing.T) {
	dir := t.TempDir()
	game := startGame(t, dir)
	p := game.connect(t)
	m := customScenario()
	m.Cells[0].Objective = true
	m.Cells[1] = engine.Cell{Terrain: "plain", Owner: "blue", Objective: true}
	for i, tc := range []struct {
		options any
		msg     string
	}{
		{nil, "invalid settlement"},
		{false, "invalid settlement"},
		{request{"holdMinutes": nil}, "invalid settlement"},
		{request{"timeLimit": "12"}, "invalid settlement"},
		{request{"timeLimit": int64(1 << 53)}, "invalid settlement"},
		{request{"scoreTarget": 2.5}, "invalid settlement"},
		{request{"unknownRule": 4}, "invalid settlement"},
		{json.RawMessage(`{"timeLimit":2,"timeLimit":4}`), "invalid settlement"},
		{request{"timeLimit": -1}, "Invalid time limit"},
		{request{"holdMinutes": -1}, "Invalid hold minutes"},
		{request{"scoreTarget": 1}, "Invalid score target"},
		{request{"scoreTarget": 4}, "Invalid score target"},
		{request{"scoreTarget": 2}, "Scenario starts with a winner"},
	} {
		p.send(request{"type": "create", "scenario": m, "side": "blue", "name": "甲", "solo": i%2 == 0, "settlement": tc.options})
		p.receipt(0, tc.msg)
	}
	p.send(request{"type": "create", "scenario": weightedScenario(), "side": "red", "name": "乙", "settlement": request{"holdMinutes": 10}})
	p.receipt(0, "Invalid hold minutes")
	if files, err := os.ReadDir(dir); err != nil || len(files) != 0 {
		t.Fatalf("rejected setup created room files: %v", err)
	}
}
