package engine

import (
	"strings"
	"testing"
)

func TestStageReportOrigin(t *testing.T) {
	for _, tc := range []struct{ name, mode, want string }{
		{"automatic", "attack", "第1集团军进入下一阶段，执行进攻计划（达成条件，自动切换）。"},
		{"manual", "defend", "第1集团军进入下一阶段，执行防守计划（手动切换）。"},
		{"paused", "attack", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s, a := deploymentField(0)
			a.Front = []int{0}
			a.Queue = []ArmyStage{{Mode: tc.mode, Line: []int{16}}}
			switch tc.name {
			case "automatic":
				s.advanceStage(a)
			case "manual":
				stageOrder(t, s, "next-stage")
			case "paused":
				stageOrder(t, s, "pause")
				s.advanceStage(a)
				if err := s.CommandArmy("blue", ArmyOrder{ArmyID: 1, Action: "next-stage"}); err == nil || err.Error() != "Plan is paused" {
					t.Fatalf("Unexpected pause result: %v", err)
				}
				if !a.Paused || len(a.Queue) != 1 {
					t.Fatal("Paused queue changed")
				}
			}
			if tc.want != "" && (a.Mode != tc.mode || len(a.Queue) != 0) {
				t.Fatal("Invalid stage transition")
			}
			for _, side := range []string{"blue", "red"} {
				count := 0
				for _, e := range s.ViewFor(side).Events {
					if strings.Contains(e.Text, "进入下一阶段") {
						count++
						if side != "blue" || tc.want == "" || e.Text != tc.want {
							t.Fatalf("Unexpected stage report for %s: %q", side, e.Text)
						}
					}
				}
				if side == "blue" && tc.want != "" && count != 1 {
					t.Fatalf("Expected one report, got %d", count)
				}
			}
		})
	}
}
