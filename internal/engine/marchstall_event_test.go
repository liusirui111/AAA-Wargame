package engine

import (
	"slices"
	"strings"
	"testing"
)

// 停军原因和撤销站数必须在同一条本方事件中，站数不包含当前受阻的一站。
func TestPassageStopEvent(t *testing.T) {
	for _, tc := range []struct {
		name  string
		next  bool
		queue []int
		text  string
	}{
		{"current", false, nil, "前路受阻，停止行军。"},
		{"currentWithQueue", false, []int{3, 4, 5, 6, 7, 15}, "前路受阻，停止行军。已取消后续6站。"},
		{"next", true, []int{2}, "下一站受阻，已停止行军。"},
		{"nextWithQueue", true, []int{2, 3, 4}, "下一站受阻，已停止行军。已取消后续2站。"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			m := passageField(0, 2)
			m.Units[2].Kind = "cavalry"
			m.Cells[47].Objective, m.Cells[47].Owner = true, "red"
			s := New(m)
			issue(t, s, 0, 1)
			for _, at := range tc.queue {
				activate(t, s, "waypoint", at)
			}
			wantAt := 1
			if !tc.next {
				// 骑兵先到目标并驻守，使步兵停在出发格。
				issue(t, s, 2, 1)
				wantAt = 0
			}
			before := len(s.Events)
			advance(t, s, 30)
			u := s.Units[0]
			if u.At != wantAt || len(u.Path)+len(u.Waypoints) != 0 || u.Progress != 0 {
				t.Fatalf("March still active: %+v", u)
			}
			if len(s.Events) != before+1 {
				t.Fatalf("Expected one stop event, got %+v", s.Events[before:])
			}
			e := s.Events[before]
			if e.Audience != "blue" || e.At == nil || *e.At != wantAt || e.From != nil || e.Text != u.Name+tc.text {
				t.Fatalf("Wrong stop event: %+v", e)
			}
			for _, side := range []string{"blue", "red", ""} {
				visible := slices.ContainsFunc(s.ViewFor(side).Events, func(event Event) bool { return event.Text == e.Text })
				if visible != (side == "blue") {
					t.Fatalf("Wrong stop event visibility for %q", side)
				}
			}
		})
	}
}

// 临时等待与绕行均要保留后续站点，不得提前报告停军或撤销。
func TestPassageNoFalseStopEvent(t *testing.T) {
	for _, detour := range []bool{false, true} {
		m := passageField(0, 2)
		m.Cells[47].Objective, m.Cells[47].Owner = true, "red"
		if detour {
			m.Units[0].At, m.Units[2].At = 8, 10
		} else {
			m.Units[2].Kind = "cavalry"
		}
		s := New(m)
		if detour {
			issue(t, s, 0, 2)
			issue(t, s, 2, 1)
		} else {
			issue(t, s, 0, 1)
			issue(t, s, 2, 8)
		}
		activate(t, s, "waypoint", 3)
		advance(t, s, 25)
		if u := s.Units[0]; len(u.Path) == 0 || !slices.Equal(u.Waypoints, []int{3}) {
			t.Fatalf("Queue lost during maneuver: %+v", u)
		}
		advance(t, s, 95)
		if u := s.Units[0]; u.At != 3 || len(u.Path)+len(u.Waypoints) > 0 {
			t.Fatalf("Queue did not complete: %+v", u)
		}
		for _, e := range s.Events {
			if strings.Contains(e.Text, "停止行军") || strings.Contains(e.Text, "取消") {
				t.Fatalf("False stop event: %s", e.Text)
			}
		}
	}
}
