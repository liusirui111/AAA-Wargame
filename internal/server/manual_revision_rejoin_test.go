package server_test

import (
	"reflect"
	"slices"
	"testing"
	"time"

	"wargame/internal/engine"
)

// 成员和手操名单按集合比较。成员离开再加入后，数组位置可能变化。
func rejoinSnapshot(t *testing.T, f revFrame01) request {
	t.Helper()
	snap := armySnapshot(armyAt(t, f.State, "blue", 8))
	slices.Sort(snap["members"].([]string))
	slices.Sort(snap["manual"].([]string))
	return snap
}

// 批量续站只允许未编组单位。保留第二支原军成员，确保离军期间军号始终存在。
func previewRejoinStop(t *testing.T, ally playerConn) batchReply {
	t.Helper()
	cmd := batchPreview(3, 26)
	cmd["unitIds"] = []string{"b", "b3"}
	ally.send(cmd)
	if err := ally.SetReadDeadline(time.Now().Add(4 * time.Second)); err != nil {
		t.Fatal(err)
	}
	var p batchReply
	if err := ally.ReadJSON(&p); err != nil {
		t.Fatal(err)
	}
	if p.Type != "waypoint-preview" || p.RequestID != 3 || p.PreviewID == 0 || len(p.Stops) != 2 ||
		p.Stops[0].UnitID != "b" || p.Stops[1].UnitID != "b3" || p.Stops[0].At == p.Stops[1].At {
		t.Fatal("Unexpected waypoint preview before rejoin")
	}
	return p
}

func TestManualRevisionRejoin(t *testing.T) {
	for _, tc := range []struct {
		name                  string
		idle, batch, transfer bool
	}{
		{name: "idle-assign", idle: true},
		{name: "active-join-free"},
		{name: "batch-rejoin", batch: true},
		{name: "transfer-back", transfer: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			host, ally, _ := armyGuardFixture(t)
			issue := func(cmd request) revFrame01 {
				t.Helper()
				return sendRevision01(t, ally, cmd, host)
			}
			if !tc.idle {
				issue(request{"type": "army", "armyId": 8, "action": "defend", "line": []int{0, 8}})
			}
			old := issue(request{"type": "order", "unitId": "b", "target": 1, "requestId": 1})
			draft := draftRevision01(t, old, "defend", 30)

			// 乙在原军之外改令，甲仍持有改令前的整线草稿。
			if tc.transfer {
				issue(request{"type": "army", "armyId": 5, "action": "form", "unitIds": []string{"b", "b3"}})
			} else {
				issue(request{"type": "army", "armyId": 8, "action": "remove", "unitIds": []string{"b"}})
			}
			var wantStops []int
			wantPath := []int{1, 2}
			if tc.batch {
				issue(request{"type": "order", "unitId": "b3", "target": 17, "requestId": 2})
				preview := previewRejoinStop(t, ally)
				issue(batchCommit(4, preview.PreviewID))
				wantPath = []int{1}
				wantStops = []int{preview.Stops[0].At}
			} else {
				issue(request{"type": "order", "unitId": "b", "target": 2, "requestId": 2})
			}
			if tc.transfer {
				issue(request{"type": "army", "armyId": 5, "action": "remove", "unitIds": []string{"b"}})
			}
			action := "join-free"
			if tc.idle {
				action = "assign"
			}
			now := issue(request{"type": "army", "armyId": 8, "action": action, "unitIds": []string{"b"}})
			if !reflect.DeepEqual(rejoinSnapshot(t, old), rejoinSnapshot(t, now)) {
				t.Fatal("Rejoined army did not recover the original snapshot fields")
			}
			i := slices.IndexFunc(now.State.Units, func(u engine.Unit) bool { return u.ID == "b" })
			if i < 0 || !slices.Equal(now.State.Units[i].Path, wantPath) || !slices.Equal(now.State.Units[i].Waypoints, wantStops) {
				t.Fatal("Rejoin lost the new route or waypoints")
			}
			if now.ManualRevisions[8] == old.ManualRevisions[8] {
				t.Fatal("Old manual revision remained valid after rejoin")
			}

			// 旧稿只返回一次拒绝。停表同步核对两席的完整状态，再用当前快照确认仍能正常画线。
			host.send(draft)
			host.receipt(30, "Plan changed")
			check := sendRevision01(t, host, request{"type": "speed", "speed": 0}, ally)
			if !reflect.DeepEqual(check, now) {
				t.Fatal("Rejected draft changed the route, waypoints or revision")
			}
			fresh := sendRevision01(t, host, draftRevision01(t, now, "defend", 31), ally)
			if !slices.Equal(armyAt(t, fresh.State, "blue", 8).Front, []int{17, 18}) {
				t.Fatal("Current draft failed to replace the front")
			}
		})
	}
}
