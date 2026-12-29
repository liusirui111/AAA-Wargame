package engine

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"
)

func TestBarrageCalcVisible(t *testing.T) {
	// 同一目视落点，守军工事、隐蔽邻格受击和完全落空均不得改变炮手战报。
	var first Event
	for _, tc := range []struct {
		at, loss int
		fort     bool
	}{
		{4, 30, false}, {4, 15, true}, {5, 17, false}, {6, 0, false},
	} {
		m := batteryField()
		m.Cells[4].Terrain = "hill"
		m.Units[1].At = tc.at
		s := New(m)
		s.Minute = 30
		s.Units[0].XP, s.Units[0].General = 50, 1
		if tc.fort {
			s.Units[1].General, s.Units[1].Stance, s.Units[1].Until = 2, "dig", 30
		}
		if !s.Vision("blue")[4] || s.Vision("blue")[5] {
			t.Fatal("Expected a visible center and hidden adjacent hex")
		}
		activate(t, s, "barrage", 4)
		advance(t, s, 8)
		// 中心按 34 × 175/200 × 80% × 110% × 115% 取整，工事与防御将领另乘 60% 和 85%。
		if got := 100 - s.Units[1].HP; got != tc.loss {
			t.Fatalf("Unexpected loss for %+v: %d", tc, got)
		}
		e := combatDetail(t, s, "blue", 38, 4, true, "中心基础 34", "邻格基础 16", "补给 ×175/200",
			"经验加成 +10%", "将领 ×115%", "中心地形 ×80%", "中心原始火力 30")
		if e.Text != "蓝军完成区域炮击。" || !strings.HasPrefix(e.Calc, "区域炮击") || *e.From != 0 {
			t.Fatalf("Unexpected barrage event: %+v", e)
		}
		if first.Text != "" && !reflect.DeepEqual(e, first) {
			t.Fatal("Barrage report disclosed occupancy or defensive modifiers")
		}
		first = e
		for _, side := range []string{"red", "viewer"} {
			for _, other := range s.ViewFor(side).Events {
				if other.From != nil || other.Text == e.Text || strings.Contains(other.Calc, "炮击") {
					t.Fatalf("Private firing details sent to %s: %+v", side, other)
				}
			}
		}
	}
}

func TestBarrageCalcImpactVision(t *testing.T) {
	for _, tc := range []struct {
		name          string
		before, after int
		auto          bool
	}{
		{"lost", 1, 16, false}, {"gained", 16, 1, false},
		{"automatic", 1, 1, true}, {"cancelled", 1, 16, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			m := batteryField()
			m.Units[2].At = tc.before
			s := New(m)
			if tc.auto {
				activate(t, s, "auto-barrage", 1)
			} else {
				activate(t, s, "barrage", 4)
			}
			advance(t, s, 7)
			s.Units[2].At = tc.after
			advance(t, s, 1)
			cancelled := tc.auto && tc.after == 16
			completed := 0
			for _, e := range s.ViewFor("blue").Events {
				if e.Text == "蓝军完成区域炮击。" {
					completed++
					if e.Category != "combat" || e.Minute != 8 || e.At == nil || *e.At != 4 {
						t.Fatalf("Invalid impact report: %+v", e)
					}
				} else if e.Category == "combat" {
					t.Fatalf("Unexpected combat report before impact: %+v", e)
				}
				if tc.after == 16 && (e.Calc != "" || e.From != nil) {
					t.Fatalf("Blind or cancelled barrage exposed fire data: %+v", e)
				}
			}
			if cancelled {
				if completed != 0 || s.Units[1].HP != 100 {
					t.Fatal("Cancelled barrage was reported or resolved")
				}
				return
			}
			if completed != 1 || s.Units[1].HP != 71 {
				t.Fatal("Expected a single resolved barrage")
			}
			if tc.after == 1 {
				e := combatDetail(t, s, "blue", 8, 4, true, "中心原始火力 29")
				if *e.From != 0 || !strings.HasPrefix(e.Calc, "区域炮击") {
					t.Fatalf("Missing visible gun position or calculation: %+v", e)
				}
				raw, err := json.Marshal(s)
				if err != nil {
					t.Fatal(err)
				}
				var restored State
				if err := json.Unmarshal(raw, &restored); err != nil {
					t.Fatal(err)
				}
				if err := ValidateState(&restored); err != nil || !reflect.DeepEqual(s.Events, restored.Events) {
					t.Fatalf("Invalid restored barrage events: %v", err)
				}
			}
		})
	}
}
