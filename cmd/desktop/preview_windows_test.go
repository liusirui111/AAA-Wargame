//go:build desktop

package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"wargame/internal/engine"
	"wargame/internal/server"
)

type previewTransport func(*http.Request) (*http.Response, error)

func (f previewTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	return f(req)
}

const previewPath = "/online/room-rules?code=ABC234"
const eastRules = `{"rules":6,"scenarioName":"东线战争","victoryTarget":70,"hasHeadquarters":true,"settlement":{"scoreTarget":80,"timeLimit":240,"holdMinutes":0}}`

func TestPreviewOnlyAcceptsReadOnlyRoomRequests(t *testing.T) {
	handler := onlineRoomRules("http://localhost", previewTransport(func(*http.Request) (*http.Response, error) {
		t.Fatal("Invalid request reached upstream")
		return nil, nil
	}))
	for _, tc := range []struct {
		method, path, key, value string
		status                   int
	}{
		{"HEAD", previewPath, "", "", 405},
		{"POST", previewPath, "", "", 405},
		{"GET", "/online/room-rules", "", "", 400},
		{"GET", previewPath + "&code=XYZ234", "", "", 400},
		{"GET", previewPath + "&url=https://other.invalid", "", "", 400},
		{"GET", previewPath + "&token=secret", "", "", 400},
		{"GET", previewPath + "%2F", "", "", 400},
		{"GET", "/online/room-rules?code=ABC01I", "", "", 400},
		{"GET", "/online/room-rules?code=ABC23", "", "", 400},
		{"GET", "/online/room-rules?code=ABC23%C5%BF", "", "", 400},
		{"GET", "/online/other?code=ABC234", "", "", 400},
		{"GET", "/online/%72oom-rules?code=ABC234", "", "", 400},
		{"GET", "https://other.invalid" + previewPath, "", "", 400},
		{"GET", previewPath, "Origin", "https://other.invalid", 403},
		{"GET", previewPath, "Sec-Fetch-Site", "cross-site", 403},
		{"GET", previewPath, "Upgrade", "websocket", 400},
	} {
		req := httptest.NewRequest(tc.method, tc.path, nil)
		if tc.key != "" {
			req.Header.Set(tc.key, tc.value)
		}
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, req)
		if w.Code != tc.status || w.Header().Get("Cache-Control") != "no-store" || !json.Valid(w.Body.Bytes()) {
			t.Fatalf("Unexpected rejection for %s %s: %d", tc.method, tc.path, w.Code)
		}
	}
}

func TestPreviewFixedUpstreamAndResponseProjection(t *testing.T) {
	for _, tc := range []struct {
		name   string
		status int
		body   string
		err    error
		want   int
	}{
		{"public", 200, eastRules, nil, 200},
		{"private fields", 200, strings.Replace(eastRules, `"rules":6`, `"token":"secret","units":["secret"],"rules":6`, 1), nil, 200},
		{"nested fields", 200, strings.Replace(eastRules, `"holdMinutes":0`, `"holdMinutes":0,"intel":"secret"`, 1), nil, 200},
		{"redirect", 302, "secret", nil, 502},
		{"invalid", 400, "secret", nil, 400},
		{"forbidden", 403, "secret", nil, 403},
		{"missing", 404, "secret", nil, 404},
		{"limited", 429, "secret", nil, 429},
		{"unavailable", 503, "secret", nil, 502},
		{"blank", 200, "{}", nil, 502},
		{"partial", 200, strings.Replace(eastRules, `"timeLimit":240,`, "", 1), nil, 502},
		{"oversized", 200, eastRules + strings.Repeat(" ", 4096), nil, 502},
		{"trailing", 200, eastRules + "{}", nil, 502},
		{"certificate", 0, "", errors.New("secret certificate details"), 502},
		{"timeout", 0, "", context.DeadlineExceeded, 504},
	} {
		t.Run(tc.name, func(t *testing.T) {
			calls := 0
			handler := onlineRoomRules("http://localhost", previewTransport(func(req *http.Request) (*http.Response, error) {
				calls++
				if req.URL.String() != publicGame+"api/room-rules?code=ABC234" || req.Method != "GET" ||
					req.URL.Scheme != "https" || req.Body != nil || req.Host != req.URL.Host {
					t.Fatal("Unexpected preview target")
				}
				if deadline, ok := req.Context().Deadline(); !ok || time.Until(deadline) > 5*time.Second {
					t.Fatal("Missing preview deadline")
				}
				if !reflect.DeepEqual(req.Header, http.Header{"Accept": {"application/json"}}) {
					t.Fatal("Client headers reached the upstream request")
				}
				if tc.err != nil {
					return nil, tc.err
				}
				return &http.Response{
					StatusCode: tc.status,
					Header:     http.Header{"Content-Type": {"application/json; charset=utf-8"}, "Location": {"https://other.invalid"}, "Set-Cookie": {"token=secret"}},
					Body:       io.NopCloser(strings.NewReader(tc.body)),
				}, nil
			}))
			req := httptest.NewRequest("GET", "/online/room-rules?code=%20abc234%20", nil)
			req.Header.Set("Origin", "http://localhost")
			req.Header.Set("Sec-Fetch-Site", "same-origin")
			for _, field := range []string{"Authorization", "Cookie", "Proxy-Authorization", "Referer", "X-Forwarded-For"} {
				req.Header.Set(field, "secret")
			}
			w := httptest.NewRecorder()
			handler.ServeHTTP(w, req)
			if calls != 1 || w.Code != tc.want || strings.Contains(w.Body.String(), "secret") ||
				w.Header().Get("Set-Cookie") != "" || w.Header().Get("Location") != "" {
				t.Fatalf("Unexpected public preview response: %d", w.Code)
			}
			if tc.want == 200 && strings.TrimSpace(w.Body.String()) != eastRules {
				t.Fatal("Public projection differs from the expected settlement")
			}
		})
	}
}

// 正式桌面路由与真实房间服务各自监听回环地址。只有测试传输层将固定联机地址改拨至临时服务。
func TestPreviewDesktopIsolatedRoom(t *testing.T) {
	// 在内置小图上制作一张总分一百的测试图，覆盖东线协议与中枢标记。
	weighted := engine.DefaultScenario()
	weighted.Name, weighted.Theater, weighted.VictoryTarget = "东线演习", "east", 70
	for i, cell := range weighted.Cells {
		if cell.Objective {
			weighted.Cells[i].VP = 20
			weighted.Cells[i].HQ = cell.Owner
		}
	}
	t.Run("east", func(t *testing.T) {
		checkPreviewRoom(t, weighted, map[string]int{"scoreTarget": 80, "timeLimit": 240})
	})
	t.Run("legacy", func(t *testing.T) {
		checkPreviewRoom(t, engine.DefaultScenario(), map[string]int{"holdMinutes": 0, "timeLimit": 240})
	})
}

func checkPreviewRoom(t *testing.T, scenario engine.Scenario, settlement map[string]int) {
	remote, err := server.New(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer remote.Close()
	upstream := httptest.NewTLSServer(http.StripPrefix("/wargame", remote.Handler()))
	defer upstream.Close()
	addr, err := url.Parse(upstream.URL)
	if err != nil {
		t.Fatal(err)
	}
	var calls atomic.Int32
	transport := previewTransport(func(req *http.Request) (*http.Response, error) {
		if req.URL.String() != publicGame+"ws" && !strings.HasPrefix(req.URL.String(), publicGame+"api/room-rules?code=") {
			return nil, errors.New("Unexpected desktop target")
		}
		calls.Add(1)
		local := req.Clone(req.Context())
		local.URL.Host = addr.Host
		return upstream.Client().Transport.RoundTrip(local)
	})
	app, err := newDesktopWithTransport(t.TempDir(), "127.0.0.1:0", transport)
	if err != nil {
		t.Fatal(err)
	}
	defer app.close()
	client := &http.Client{Timeout: 5 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	launch, err := client.Get(app.entry)
	if err != nil {
		t.Fatal(err)
	}
	launch.Body.Close()
	if launch.StatusCode != http.StatusSeeOther || len(launch.Cookies()) != 1 {
		t.Fatal("Desktop launch failed")
	}
	cookie := launch.Cookies()[0]
	origin := "http://" + launch.Request.URL.Host
	get := func(path string, authorized bool, status int) string {
		t.Helper()
		req, err := http.NewRequest("GET", origin+path, nil)
		if err != nil {
			t.Fatal(err)
		}
		if authorized {
			req.AddCookie(cookie)
		}
		res, err := client.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		data, err := io.ReadAll(res.Body)
		if err != nil || res.StatusCode != status {
			t.Fatalf("Desktop request %s returned %d: %v", path, res.StatusCode, err)
		}
		return string(data)
	}
	get(previewPath, false, 404)
	get("/api/scenario", true, 200)
	get("/api/room-rules?code=ABC234", true, 404)
	headers := http.Header{"Origin": {origin}, "Cookie": {cookie.Name + "=" + cookie.Value}}
	dialer := websocket.Dialer{HandshakeTimeout: 5 * time.Second}
	create := func(path string, solo bool) (*websocket.Conn, string) {
		t.Helper()
		host, _, err := dialer.Dial("ws://"+launch.Request.URL.Host+path, headers)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = host.Close() })
		if err := host.WriteJSON(map[string]any{
			"type": "create", "name": "甲", "side": "blue", "solo": solo,
			"scenario": scenario, "settlement": settlement,
		}); err != nil {
			t.Fatal(err)
		}
		if err := host.SetReadDeadline(time.Now().Add(10 * time.Second)); err != nil {
			t.Fatal(err)
		}
		var welcome struct{ Type, Code string }
		if err := host.ReadJSON(&welcome); err != nil || welcome.Type != "welcome" || !roomCode.MatchString(welcome.Code) {
			t.Fatalf("Desktop create did not receive a room code: %v", err)
		}
		return host, welcome.Code
	}
	solo, localCode := create("/ws", true)
	get("/api/room-rules?code="+localCode, true, 404)
	releasePreviewRoom(t, solo)
	if calls.Load() != 0 {
		t.Fatal("Solo play or unauthenticated requests contacted the online service")
	}
	host, code := create("/online", false)
	path := "/online/room-rules?code=" + code
	get("/api/room-rules?code="+code, true, 404)
	var public publicRoomRules
	wantRules := 5
	if scenario.Theater == "east" {
		wantRules = 6
	}
	if err := json.Unmarshal([]byte(get(path, true, 200)), &public); err != nil || !public.valid() ||
		public.Rules != wantRules || public.ScenarioName != scenario.Name || public.VictoryTarget != scenario.VictoryTarget ||
		*public.HasHeadquarters != (scenario.Theater == "east") ||
		*public.Settlement.ScoreTarget != settlement["scoreTarget"] || *public.Settlement.TimeLimit != 240 ||
		*public.Settlement.HoldMinutes != 0 || calls.Load() != 2 {
		t.Fatalf("Desktop preview did not use the host's custom rules: %v", err)
	}
	releasePreviewRoom(t, host)
	get(path, true, 404)
}

func releasePreviewRoom(t *testing.T, host *websocket.Conn) {
	t.Helper()
	if err := host.WriteJSON(map[string]string{"type": "leave"}); err != nil {
		t.Fatal(err)
	}
	for {
		if _, _, err := host.ReadMessage(); err != nil {
			if !websocket.IsCloseError(err, websocket.CloseNormalClosure) {
				t.Fatal(err)
			}
			break
		}
	}
}
