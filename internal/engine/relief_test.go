package engine

import (
	"reflect"
	"slices"
	"testing"
)

// 步兵从上岸向据点进发，骑兵中途先到桥上。远桥在最东侧，可另开相邻便桥。
func reliefCrossing(t *testing.T, nearby bool, enemy int) *State {
	t.Helper()
	m := testBoard()
	m.Units[0].At, m.Units[1].At = 9, enemy
	m.Cells[25].Objective = true
	for at := 16; at < 24; at++ {
		m.Cells[at].Terrain = "river"
	}
	m.Cells[17].Terrain, m.Cells[23].Terrain = "bridge", "bridge"
	if nearby {
		m.Cells[18].Terrain = "bridge"
	}
	v := m.Units[0]
	v.ID, v.Kind, v.At = "screen", "cavalry", 8
	m.Units = append(m.Units, v)
	s := New(m)
	issue(t, s, 0, 25)
	activate(t, s, "waypoint", 24)
	issue(t, s, 2, 17)
	s.Units[2].Disruption = 36
	advance(t, s, 16)
	return s
}

func TestReliefApproach(t *testing.T) {
	s := reliefCrossing(t, false, 47)
	u := &s.Units[0]
	if u.At != 9 || !slices.Equal(u.Path, []int{17, 25}) || !slices.Equal(u.Waypoints, []int{24}) {
		t.Fatalf("Column abandoned a contested crossing for the distant bridge: %+v", u)
	}
	if !reflect.DeepEqual(s.ViewFor("blue"), reliefCrossing(t, false, 46).ViewFor("blue")) {
		t.Fatal("Hidden contact affected the relief route")
	}
	// 前队先占据点再撤出，不能清空后队命令。出发格在让路的这一分钟仍被占用。
	if u.Progress != 16.0/48 {
		t.Fatalf("Lost progress when cavalry reached the bridge: %+v", u)
	}
	issue(t, s, 2, 25)
	advance(t, s, 14)
	if s.Units[2].At != 25 || u.At != 9 || u.Progress != 1 || !slices.Equal(u.Path, []int{17, 25}) {
		t.Fatal("Rear unit entered the vacated cell early or lost its order")
	}
	advance(t, s, 1)
	if u.At != 17 || u.Progress != 0 {
		t.Fatal("Rear unit failed to enter the cleared bridge")
	}
	advance(t, s, 13)
	if u.At != 17 || !slices.Equal(u.Path, []int{25}) || !slices.Equal(u.Waypoints, []int{24}) {
		t.Fatal("Relief force did not wait for the recovering garrison")
	}
	issue(t, s, 2, 26)
	advance(t, s, 14)
	if s.Units[2].At != 26 || u.At != 17 || u.Progress != 0 {
		t.Fatal("Relief force overlapped a departing garrison")
	}
	advance(t, s, 24)
	if u.At != 25 || !slices.Equal(u.Path, []int{24}) {
		t.Fatal("Relief did not resume the queued march")
	}
	advance(t, s, 24)
	if u.At != 24 || len(u.Path)+len(u.Waypoints) > 0 {
		t.Fatal("Relief column failed to finish its orders")
	}
}

func TestReliefShortDetourAndRelease(t *testing.T) {
	s := reliefCrossing(t, true, 47)
	if u := s.Units[0]; !slices.Equal(u.Path, []int{18, 25}) || u.Progress <= 0 || !slices.Equal(u.Waypoints, []int{24}) {
		t.Fatalf("Available short detour ignored: %+v", u)
	}
	s = reliefCrossing(t, false, 47)
	// 孤立状态每轮恢复两点，守军在第一百分钟恢复完毕。
	// 现在守军不必撤离，后队应在第四十八分钟借道抵达，随后继续执行追加命令。
	advance(t, s, 31)
	if u := s.Units[0]; u.At != 9 || u.Progress != 47.0/48 || !slices.Equal(u.Waypoints, []int{24}) {
		t.Fatalf("Column crossed the occupied bridge early: %+v", u)
	}
	advance(t, s, 1)
	if u := s.Units[0]; u.At != 25 || s.Units[2].At != 17 || !slices.Equal(u.Path, []int{24}) {
		t.Fatalf("Column missed its scheduled crossing: %+v", u)
	}
	advance(t, s, 54)
	if u := s.Units[0]; s.Units[2].Disruption != 0 || u.At != 24 || u.Progress != 0 || len(u.Path)+len(u.Waypoints) != 0 {
		t.Fatalf("Column waited indefinitely behind an idle guard: %+v", u)
	}
	s = reliefCrossing(t, false, 47)
	issue(t, s, 0, -1)
	advance(t, s, 40)
	if u := s.Units[0]; u.At != 9 || u.Progress != 0 || len(u.Path)+len(u.Waypoints) > 0 {
		t.Fatal("A canceled order resumed without permission")
	}
}

func TestReliefStableGarrison(t *testing.T) {
	s := reliefCrossing(t, false, 47)
	issue(t, s, 2, 25)
	advance(t, s, 34)
	if s.Units[0].At != 17 || !slices.Equal(s.Units[0].Path, []int{25}) || s.Units[2].At != 25 {
		t.Fatal("Relief order was canceled while the garrison was recovering")
	}
	advance(t, s, 70)
	if u := s.Units[0]; s.Units[2].Disruption != 0 || u.At != 17 || len(u.Path) != 0 || u.Progress != 0 {
		t.Fatalf("Order remained active after a permanent garrison secured the point: %+v", u)
	}
}
