package engine

import (
	"slices"
	"testing"
)

func TestDeploymentTransitCorridor(t *testing.T) {
	s, a := deploymentField(0, 1, 2, 3)
	// 第一支守军已改为手操，另两支不归本军指挥。四格阵线只剩第四格能落脚。
	a.Members = a.Members[:2]
	a.Manual = []string{"p1"}
	a.Front = []int{1, 2, 3, 4}
	for at := 8; at < 15; at++ {
		s.Cells[at].Terrain = "river"
	}
	s.Cells[0].Road, s.Cells[1].Road = true, true
	s.Cells[2].Terrain, s.Cells[3].Terrain = "hill", "forest"
	s.deployArmy(a)
	u := &s.Units[0]
	if len(a.Targets) != 1 || a.Targets[u.ID] != 4 || !slices.Equal(u.Path, a.Front) {
		t.Fatalf("Expected a route through the full column to the empty position: %+v", a)
	}
	const cost = 16 + 48 + 36 + 24
	for minute := 1; minute < cost; minute++ {
		advance(t, s, 1)
		if u.At != 0 || u.Progress != float64(minute)/cost {
			t.Fatalf("Invalid transit progress at minute %d: %+v", minute, u)
		}
	}
	advance(t, s, 1)
	if u.At != 4 || len(u.Path) != 0 || u.Progress != 0 {
		t.Fatalf("Failed to reach the first open position on time: %+v", u)
	}
	for i := 1; i <= 3; i++ {
		if guard := s.Units[i]; guard.At != i || len(guard.Path) != 0 || guard.Stance != "" {
			t.Fatalf("Crossing changed a friendly garrison: %+v", guard)
		}
	}
}

func TestDeploymentTransitRedirect(t *testing.T) {
	s, a := deploymentField(0, 1, 2)
	a.Members = a.Members[:1]
	a.Front = []int{3}
	s.Cells[8].Terrain, s.Cells[9].Terrain = "river", "river"
	s.deployArmy(a)
	advance(t, s, 60)
	u := &s.Units[0]
	if u.At != 0 || !slices.Equal(u.Path, []int{1, 2, 3}) || u.Progress != 60.0/72 {
		t.Fatalf("Unexpected original crossing: %+v", u)
	}
	// 改令后两段共用，最后一段改道，只能沿用前四十八分钟。
	sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 1, Action: "defend", Line: []int{10}})
	if !slices.Equal(u.Path, []int{1, 2, 10}) || u.Progress != 48.0/72 {
		t.Fatalf("Redirect retained time from a different exit: %+v", u)
	}
	advance(t, s, 23)
	if u.At != 0 {
		t.Fatal("Reached the new exit early")
	}
	advance(t, s, 1)
	if u.At != 10 || len(u.Path) != 0 {
		t.Fatal("Redirect failed to reach the new exit")
	}
}

func TestDeploymentTransitHeldTarget(t *testing.T) {
	s, a := deploymentField(0, 2)
	a.Front = []int{2}
	a.Targets = map[string]int{"p0": 2}
	s.Units[0].setPath([]int{1, 2})
	s.deployArmy(a)
	if a.Targets["p1"] != 2 || a.Targets["p0"] == 2 || s.Units[1].Stance != "dig" || len(s.Units[1].Path) > 0 {
		t.Fatalf("A previous order displaced the current defender: %+v", a.Targets)
	}
	advance(t, s, 40)
	if s.Units[0].At == 2 || s.Units[1].At != 2 {
		t.Fatal("Two members competed for a held destination")
	}
}

func TestDeploymentTransitGunGuard(t *testing.T) {
	s := New(batteryField())
	sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 1, Action: "defend", UnitIDs: []string{"b"}, Line: []int{0}})
	if at, ok := s.Armies[0].Targets["b"]; !ok || at != 0 || len(s.Units[0].Path) != 0 {
		t.Fatal("An available passage pulled a gun off its defensive position")
	}
	// 换防至远处后，炮兵仍能借道两侧友军前往支援阵位。
	sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 1, Action: "defend", Line: []int{40}})
	path := s.Units[0].Path
	if len(path) < 2 || (path[0] != 1 && path[0] != 8) || s.KnownOccupancy("blue")[path[len(path)-1]] != 0 {
		t.Fatalf("Expected an empty support position beyond friendly troops: %v", path)
	}
}
