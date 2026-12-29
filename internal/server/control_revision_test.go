package server_test

import (
	"reflect"
	"slices"
	"testing"

	"github.com/gorilla/websocket"
	"wargame/internal/engine"
)

func controlRevisionUnit(t *testing.T, frame revFrame01, id string) engine.Unit {
	t.Helper()
	for _, u := range frame.State.Units {
		if u.ID == id {
			return u
		}
	}
	t.Fatalf("Missing unit: %s", id)
	return engine.Unit{}
}

// 旧视图只看到前一条手动路线。新鲜确认仍遵循本部归队、全军归队和单军暂停各自的原有规则。
func TestControlRevisionStaleAndFresh(t *testing.T) {
	for _, tc := range []struct {
		name, action string
		paused       bool
	}{
		{"unit", "return-unit", false}, {"resume", "resume", true}, {"return-all", "resume", false}, {"pause", "pause", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			host, ally, _ := armyGuardFixture(t)
			issue := func(cmd request) revFrame01 { return sendRevision01(t, ally, cmd, host) }
			issue(request{"type": "army", "armyId": 8, "action": "defend", "line": []int{17, 18}})
			if tc.paused {
				issue(request{"type": "army", "armyId": 8, "action": "pause"})
			}
			before := issue(request{"type": "order", "unitId": "b", "target": 1, "requestId": 1})
			cmd := request{"type": "army", "armyId": 8, "action": tc.action, "expectedManualRevision": before.ManualRevisions[8], "requestId": 3}
			if tc.action == "return-unit" {
				cmd["unitIds"] = []string{"b"}
			}
			changed := issue(request{"type": "order", "unitId": "b", "target": 2, "requestId": 2})
			a := armyAt(t, changed.State, "blue", 8)
			manual := controlRevisionUnit(t, changed, "b")
			auto := controlRevisionUnit(t, changed, "b2")
			if !slices.Equal(a.Manual, []string{"b"}) || !slices.Equal(manual.Path, []int{1, 2}) || a.Paused != tc.paused {
				t.Fatal("Missing changed manual order")
			}
			host.send(cmd)
			host.receipt(3, "Plan changed")
			if !reflect.DeepEqual(changed, sendRevision01(t, host, request{"type": "speed", "speed": 0}, ally)) {
				t.Fatal("Stale control changed team state")
			}
			cmd["expectedManualRevision"] = changed.ManualRevisions[8]
			cmd["requestId"] = 4
			fresh := sendRevision01(t, host, cmd, ally)
			result := armyAt(t, fresh.State, "blue", 8)
			m := controlRevisionUnit(t, fresh, "b")
			n := controlRevisionUnit(t, fresh, "b2")
			if tc.action == "pause" {
				t.Logf("Manual b %v -> %v, automatic b2 %v -> %v; manual membership %v -> %v", manual.Path, m.Path, auto.Path, n.Path, a.Manual, result.Manual)
				if len(auto.Path) == 0 || len(m.Path) != 0 || len(n.Path) != 0 || !result.Paused || !slices.Equal(a.Manual, result.Manual) {
					t.Fatal("Fresh army pause did not stop both routes")
				}
			} else if result.Paused || len(result.Manual) != 0 || slices.Equal(manual.Path, m.Path) {
				t.Fatal("Fresh control failed to restore automatic deployment")
			}
		})
	}
}

func TestControlRevisionStrict(t *testing.T) {
	host, ally, _ := armyGuardFixture(t)
	before := sendRevision01(t, host, request{"type": "army", "armyId": 8, "action": "defend", "line": []int{17, 18}}, ally)
	rev := before.ManualRevisions[8]
	for i, bad := range []any{nil, 0, -1, 1.25, 1 << 53, "1", true, []int{1}} {
		host.send(request{"type": "army", "armyId": 8, "action": "pause", "requestId": i + 1, "expectedManualRevision": bad})
		host.receipt(i+1, "Invalid army order")
	}
	for i, extra := range []request{{"side": "blue"}, {"unitIds": nil}, {"armyId": 0}, {"armyId": 9}, {"action": "return-unit"}, {"action": "return-unit", "unitIds": []string{"b", "b2"}}} {
		cmd := request{"type": "army", "armyId": 8, "action": "pause", "expectedManualRevision": rev, "requestId": 10 + i}
		for k, v := range extra {
			cmd[k] = v
		}
		host.send(cmd)
		host.receipt(10+i, "Invalid army order")
	}
	raw := `{"type":"army","armyId":8,"action":"pause","expectedManualRevision":1,"expectedManualRevision":2,"requestId":18}`
	if err := host.WriteMessage(websocket.TextMessage, []byte(raw)); err != nil {
		t.Fatal(err)
	}
	host.receipt(18, "Invalid army order")
	if !reflect.DeepEqual(before, sendRevision01(t, host, request{"type": "speed", "speed": 0}, ally)) {
		t.Fatal("Malformed control changed state")
	}
}
