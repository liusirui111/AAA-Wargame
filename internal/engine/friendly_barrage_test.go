package engine

import (
	"encoding/json"
	"fmt"
	"reflect"
	"strings"
	"testing"
)

const friendlyBarrageNote = "受到己方炮击波及，实际损失按本轮合计结算"

// 实算只属于受击单位，炮手报告、普通文本、对手和旁观者均不附加提示。
func checkFriendlyNote(t *testing.T, s *State, side string, at int, want bool) {
	t.Helper()
	for _, viewer := range []string{"blue", "red", "viewer"} {
		count := 0
		for _, e := range s.ViewFor(viewer).Events {
			if strings.Contains(e.Text, friendlyBarrageNote) {
				t.Fatal("Notice escaped into event text")
			}
			if !strings.Contains(e.Calc, friendlyBarrageNote) {
				continue
			}
			if viewer != side || e.At == nil || *e.At != at || e.From != nil || e.Category != eventCombat || !strings.HasPrefix(e.Calc, "受击合计 ") || strings.Count(e.Calc, friendlyBarrageNote) != 1 {
				t.Fatalf("Unexpected friendly fire disclosure for %s: %+v", viewer, e)
			}
			count++
		}
		if count > 1 || (count == 1) != (want && viewer == side) {
			t.Fatalf("Wrong notice count for %s: %d", viewer, count)
		}
	}
}

func TestFriendlyBarrageNotice(t *testing.T) {
	// 双方炮兵都在第八分钟结算，常规射击不参与。中心与邻格分别为九点和四点。
	for _, tc := range []struct {
		name, side                              string
		blueAim, redAim, gunHP, hp, total, loss int
		marked, routed                          bool
		detail                                  string
	}{
		{"center", "blue", 3, 23, 100, 100, 9, 9, true, false, "组织度 100 → 98"},
		{"ring", "blue", 2, 23, 100, 100, 4, 4, true, false, "组织度 100 → 98"},
		{"red", "red", 16, 3, 100, 100, 9, 9, true, false, "组织度 100 → 98"},
		{"enemy", "blue", 16, 3, 100, 100, 9, 9, false, false, "组织度 100 → 98"},
		{"mixed", "blue", 2, 3, 100, 100, 13, 13, true, false, "组织度 100 → 95"},
		{"minimum", "blue", 3, 23, 1, 100, 1, 1, true, false, "组织度 100 → 98"},
		{"miss", "blue", 16, 23, 100, 100, 0, 0, false, false, ""},
		{"collapse", "blue", 3, 3, 100, 20, 18, 15, true, false, "触发溃退保护"},
		{"routed", "blue", 3, 23, 100, 100, 9, 3, true, true, "撤离途中伤亡按四分之一向上取整"},
		{"destroyed", "blue", 3, 23, 100, 1, 9, 1, true, false, "部队被歼灭"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			m := suppliedField()
			m.Cells[27].Terrain = "town"
			m.Units[0].Kind, m.Units[1].Kind, m.Units[1].At = "artillery", "artillery", 7
			m.Units = append(m.Units, Unit{ID: "target", Name: "步兵旅", At: 3, Side: tc.side, Kind: "infantry", HP: 100, Supply: 100, Morale: 100})
			s := New(m)
			disableAutoBarrages(t, s)
			s.Units[0].HP, s.Units[2].HP = tc.gunHP, tc.hp
			activate(t, s, "barrage", tc.blueAim)
			if err := s.Tactic("red", "r", "barrage", tc.redAim); err != nil {
				t.Fatal(err)
			}
			advance(t, s, 7)
			if tc.routed {
				s.Units[2].Disruption = 100
				s.startRegroup()
				s.routeBrokenUnits()
				if len(s.Units[2].Path) == 0 {
					t.Fatal("Missing rout path")
				}
			}
			advance(t, s, 1)
			checkFriendlyNote(t, s, tc.side, 3, tc.marked)
			if s.Casualties.forSide(tc.side).HP != tc.loss {
				t.Fatalf("Incorrect loss: %+v", s.Casualties)
			}
			if tc.loss == 0 {
				for _, e := range s.Events {
					if e.Minute == 8 && e.At != nil && *e.At == 3 && e.Calc != "" {
						t.Fatal("Spurious hit report")
					}
				}
				return
			}
			e := combatDetail(t, s, tc.side, 8, 3, false, fmt.Sprintf("受击合计 %d，", tc.total), fmt.Sprintf("兵力 %d → %d，实际损失 %d", tc.hp, tc.hp-tc.loss, tc.loss), tc.detail)
			if e.Text != fmt.Sprintf("步兵旅遭受火力打击，损失%d点兵力。", tc.loss) || strings.Contains(e.Calc, "敌") || strings.Contains(e.Calc, "蓝军") || strings.Contains(e.Calc, "红军") {
				t.Fatal("Unexpected damage attribution")
			}
			if tc.hp == tc.loss {
				if len(s.Units) != 2 || s.Casualties.forSide(tc.side).Units != 1 {
					t.Fatal("Wrong destruction accounting")
				}
			} else if s.Units[2].HP != tc.hp-tc.loss || s.Units[2].Routed != (tc.routed || tc.name == "collapse") {
				t.Fatal("Wrong survivor state")
			}
			raw, err := json.Marshal(s)
			if err != nil {
				t.Fatal(err)
			}
			var saved State
			if err = json.Unmarshal(raw, &saved); err != nil {
				t.Fatal(err)
			}
			if err = ValidateState(&saved); err != nil || !reflect.DeepEqual(s.Events, saved.Events) {
				t.Fatalf("Changed stored events: %v", err)
			}
			checkFriendlyNote(t, &saved, tc.side, 3, tc.marked)
		})
	}
}

func TestFriendlyBarrageVolley(t *testing.T) {
	m := suppliedField()
	m.Units[0].Kind, m.Units[1].At = "artillery", 3
	m.Units = append(m.Units, Unit{ID: "watch", Name: "观察哨", Side: "blue", Kind: "cavalry", At: 2, HP: 100, Supply: 100, Morale: 100})
	s := New(m)
	advance(t, s, 2)
	activate(t, s, "barrage", 3)
	advance(t, s, 8)
	checkFriendlyNote(t, s, "blue", 2, true)
	combatDetail(t, s, "blue", 10, 2, false, "受击合计 14", "转为压制 7", "兵力 88 → 81", "组织度 93 → 70", friendlyBarrageNote)
	combatDetail(t, s, "red", 10, 3, false, "受击合计 17", "转为压制 8", "兵力 90 → 81", "组织度 95 → 67")
	advance(t, s, 5)
	if strings.Contains(combatDetail(t, s, "blue", 15, 2, false, "受击合计").Calc, friendlyBarrageNote) {
		t.Fatal("Notice persisted into a later volley")
	}
}

func TestFriendlyBarrageCanceled(t *testing.T) {
	s := New(batteryField())
	activate(t, s, "auto-barrage", 1)
	advance(t, s, 7)
	if !s.Units[0].AutoAim || s.Units[0].Aim != 4 {
		t.Fatal("Missing automatic shot")
	}
	s.Units[2].At = 3
	advance(t, s, 1)
	if s.Units[2].HP != 100 || s.Units[1].HP != 100 {
		t.Fatal("Unsafe shot fired")
	}
	checkFriendlyNote(t, s, "blue", 3, false)
}

func TestFriendlyBarrageMultipleGuns(t *testing.T) {
	// 先后两次己方命中和一次敌方命中只添一条提示，最后一发不覆盖先前标记。
	m := suppliedField()
	m.Units[0].Kind, m.Units[1].Kind, m.Units[1].At = "artillery", "artillery", 7
	gun := m.Units[0]
	gun.ID, gun.At = "second", 8
	target := Unit{ID: "target", Name: "步兵旅", Side: "blue", Kind: "infantry", At: 3, HP: 100, Morale: 100, Supply: 100}
	m.Units = []Unit{m.Units[0], gun, m.Units[1], target}
	s := New(m)
	disableAutoBarrages(t, s)
	for _, u := range s.Units[:3] {
		if err := s.Tactic(u.Side, u.ID, "barrage", 3); err != nil {
			t.Fatal(err)
		}
	}
	advance(t, s, 8)
	checkFriendlyNote(t, s, "blue", 3, true)
	combatDetail(t, s, "blue", 8, 3, false, "受击合计 27", "兵力 100 → 73", "组织度 100 → 81", friendlyBarrageNote)

	// 六炮同时命中才能超过满编部队的单轮伤亡上限。
	for i, at := range []int{1, 5, 6} {
		gun.ID, gun.At = fmt.Sprintf("extra%d", i), at
		m.Units = append(m.Units, gun)
	}
	s = New(m)
	disableAutoBarrages(t, s)
	for _, u := range s.Units {
		if u.Kind == "artillery" {
			if err := s.Tactic(u.Side, u.ID, "barrage", 3); err != nil {
				t.Fatal(err)
			}
		}
	}
	advance(t, s, 8)
	checkFriendlyNote(t, s, "blue", 3, true)
	combatDetail(t, s, "blue", 8, 3, false, "受击合计 54", "兵力 100 → 50", "触发溃退保护", friendlyBarrageNote)
}
