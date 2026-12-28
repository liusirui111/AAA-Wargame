package engine

import (
	"encoding/json"
	"os"
	"reflect"
	"slices"
	"testing"
)

// 始终从前端加载正式战役，防止误用性能测试的合成地图。
func TestArmyCampaign(t *testing.T) {
	if os.Getenv("WARGAME_AI_GRAND") != "1" {
		t.Skip("Army campaign requires WARGAME_AI_GRAND=1 and Node 24")
	}
	m := aiMeasuredField(t)
	if m.Width != 84 || m.Height != 54 || m.Name != "马恩河大会战" {
		t.Fatalf("Unexpected campaign: %s %dx%d", m.Name, m.Width, m.Height)
	}
	t.Run("TwoCrossings", func(t *testing.T) { campaignCrossings(t, New(m)) })
	t.Run("DirectCrossing", func(t *testing.T) { campaignDirect(t, New(m)) })
	t.Run("MassCrossing", func(t *testing.T) { campaignMass(t, New(m)) })
	t.Run("ContestedBridge", func(t *testing.T) { campaignBattle(t, New(m)) })
	t.Run("AlliedControl", func(t *testing.T) { campaignControl(t, New(m)) })
	t.Run("LostContact", func(t *testing.T) { campaignFog(t, m) })
}

func campaignMass(t *testing.T, s *State) {
	ids := []string{"b7", "b8", "b9", "b10", "b11", "b12", "b13"}
	line := campaignLine(28, 27)
	campaignCommand(t, s, "blue", ArmyOrder{ArmyID: 1, Action: "attack", UnitIDs: ids, Line: line})
	var onLine, supporting int
	for range 3 {
		advance(t, s, 300)
		a := s.armySlot("blue", 1)
		if a == nil {
			t.Fatal("Entire column lost before reaching the crossing")
		}
		onLine, supporting = 0, 0
		for _, id := range a.Members {
			u := campaignUnit(t, s, id)
			if u.Kind != "artillery" && slices.Contains(line, u.At) {
				onLine++
			}
			if u.Kind == "artillery" {
				distance := min(s.distance(line[0], u.At), s.distance(line[1], u.At), s.distance(line[2], u.At))
				if distance == 2 || distance == 3 {
					supporting++
				}
			}
		}
		t.Logf("Minute %d survivors=%v on line=%d supporting guns=%d", s.Minute, a.Members, onLine, supporting)
	}
	if onLine < 2 || supporting == 0 {
		t.Error("Insufficient troops on the north bank or no fire support")
	}
}

func campaignDirect(t *testing.T, s *State) {
	// 使用相同的南岸终点，观察省略防线、直接从开局阵位进攻的实际耗时。
	line := campaignLine(16, 34)
	ids := []string{"b3", "b5"}
	campaignCommand(t, s, "blue", ArmyOrder{ArmyID: 1, Action: "attack", UnitIDs: ids, Line: line})
	for _, id := range ids {
		u := campaignUnit(t, s, id)
		t.Logf("Opening %s route length=%d", id, len(u.Path))
	}
	for range 660 {
		advance(t, s, 1)
		if slices.Contains(line, campaignUnit(t, s, "b3").At) && slices.Contains(line, campaignUnit(t, s, "b5").At) {
			break
		}
	}
	for _, id := range ids {
		u := campaignUnit(t, s, id)
		t.Logf("Minute %d %s at (%d,%d), remaining=%d", s.Minute, id, u.At%84+1, u.At/84+1, len(u.Path))
		if !slices.Contains(line, u.At) {
			t.Errorf("Direct order failed for %s", id)
		}
	}
}

// 使用地图界面的列、行坐标，从一开始。
func campaignCell(x, y int) int { return (y-1)*84 + x - 1 }

func campaignLine(x, y int) []int {
	at := campaignCell(x, y)
	return []int{at, at + 1, at + 2}
}

func campaignCommand(t *testing.T, s *State, side string, order ArmyOrder) {
	t.Helper()
	if err := s.CommandArmy(side, order); err != nil {
		t.Fatalf("%s at minute %d, order %+v: %v", side, s.Minute, order, err)
	}
	if err := ValidateState(s); err != nil {
		t.Fatalf("Invalid save after %+v: %v", order, err)
	}
}

func campaignUnit(t *testing.T, s *State, id string) Unit {
	t.Helper()
	for _, u := range s.Units {
		if u.ID == id {
			return u
		}
	}
	t.Fatalf("Missing %s at minute %d", id, s.Minute)
	return Unit{}
}

func campaignCrossings(t *testing.T, s *State) {
	// 两处无守军的渡口，先分散设防，再向对岸推进。中途不下单兵指令。
	lanes := []struct {
		id     int
		troops []string
		front  []int
		line   []int
		bridge int
	}{
		{1, []string{"b3", "b5"}, campaignLine(14, 29), campaignLine(16, 34), campaignCell(16, 31)},
		{2, []string{"b11", "b12"}, campaignLine(31, 35), campaignLine(28, 27), campaignCell(29, 31)},
	}
	for _, lane := range lanes {
		if s.Cells[lane.bridge].Terrain != "bridge" {
			t.Fatalf("Missing bridge at %d", lane.bridge)
		}
		campaignCommand(t, s, "blue", ArmyOrder{ArmyID: lane.id, Action: "defend", UnitIDs: lane.troops, Line: lane.front})
	}
	advance(t, s, 240)
	for _, lane := range lanes {
		for _, id := range lane.troops {
			u := campaignUnit(t, s, id)
			if !slices.Contains(lane.front, u.At) || u.Stance != "dig" || u.Until > s.Minute {
				t.Errorf("Defense incomplete at minute %d: %+v", s.Minute, u)
			}
		}
		campaignCommand(t, s, "blue", ArmyOrder{ArmyID: lane.id, Action: "attack", Line: lane.line})
	}
	crossed := map[string]int{}
	arrived := map[string]int{}
	for range 420 {
		advance(t, s, 1)
		for _, lane := range lanes {
			for _, id := range lane.troops {
				u := campaignUnit(t, s, id)
				if u.At == lane.bridge && crossed[id] == 0 {
					crossed[id] = s.Minute
				}
				if slices.Contains(lane.line, u.At) && arrived[id] == 0 {
					arrived[id] = s.Minute
				}
			}
		}
		if len(arrived) == 4 {
			break
		}
	}
	for _, lane := range lanes {
		a := s.ViewFor("blue").armySlot("blue", lane.id)
		if a == nil || !slices.Equal(a.Front, lane.front) || !slices.Equal(a.Offensive, lane.line) || len(a.Manual) != 0 {
			t.Fatalf("Army %d lost its plan", lane.id)
		}
		for _, id := range lane.troops {
			u := campaignUnit(t, s, id)
			t.Logf("%s bridge=%d line=%d final=(%d,%d) target=%d remaining=%d", id, crossed[id], arrived[id], u.At%84+1, u.At/84+1, a.Targets[id], len(u.Path))
			if crossed[id] == 0 || arrived[id] <= crossed[id] || !slices.Contains(lane.line, u.At) {
				t.Errorf("%s failed to cross and hold its line by minute %d", id, s.Minute)
			}
		}
	}
}

func campaignBattle(t *testing.T, s *State) {
	// 两侧都用一号槽，北岸防守，南岸向北攻击，蓝军进攻线包含河面。
	campaignCommand(t, s, "red", ArmyOrder{ArmyID: 1, Action: "defend", UnitIDs: []string{"r20", "r21", "r22", "r23"}, Line: campaignLine(70, 24)})
	campaignCommand(t, s, "blue", ArmyOrder{ArmyID: 1, Action: "attack", UnitIDs: []string{"b20", "b21", "b22", "b23"}, Line: campaignLine(70, 24)})
	bridge := campaignCell(71, 25)
	firstContact, firstOccupation, cavalryArrival := 0, 0, 0
	t.Logf("Opening cavalry route=%d", len(campaignUnit(t, s, "b21").Path))
	for range 240 {
		advance(t, s, 1)
		if s.Minute == 100 && cavalryArrival == 0 {
			campaignDetour(t, s, bridge)
		}
		if firstOccupation == 0 && s.Cells[bridge].Owner == "blue" {
			firstOccupation = s.Minute
		}
		for _, u := range s.Units {
			if u.ID == "b21" && u.At == bridge && cavalryArrival == 0 {
				cavalryArrival = s.Minute
			}
			if u.Fighting && s.distance(u.At, bridge) <= 1 && firstContact == 0 {
				firstContact = s.Minute
			}
		}
	}
	t.Logf("First contact=%d first blue capture=%d cavalry arrival=%d owner=%s", firstContact, firstOccupation, cavalryArrival, s.Cells[bridge].Owner)
	if cavalryArrival == 0 {
		t.Error("Cavalry failed to return to the reopened crossing")
	}
	for _, side := range []string{"blue", "red"} {
		view := s.ViewFor(side)
		if len(view.Armies) > 1 || len(view.Armies) == 1 && view.Armies[0].Side != side {
			t.Fatalf("Enemy army visible to %s", side)
		}
		hp := 0
		for _, u := range view.Units {
			if u.Side == side && len(view.Armies) == 1 && slices.Contains(view.Armies[0].Members, u.ID) {
				hp += u.HP
				t.Logf("%s at (%d,%d), HP=%d stance=%s remaining=%d", u.ID, u.At%84+1, u.At/84+1, u.HP, u.Stance, len(u.Path))
			}
		}
		t.Logf("%s surviving army HP=%d", side, hp)
		if hp >= 400 {
			t.Errorf("Expected combat losses for %s", side)
		}
	}
	if firstContact == 0 || firstOccupation == 0 {
		t.Error("Offensive failed to reach the contested bridge")
	}
}

// 在独立读档上向原目标发一次普通行军令，与未干预的集团军比较，保留主推演轨迹。
func campaignDetour(t *testing.T, s *State, bridge int) {
	u := campaignUnit(t, s, "b21")
	if u.Fighting || len(u.Path) == 0 || s.occupancy()[bridge] != 0 {
		t.Fatal("Expected a marching cavalry unit and an open crossing")
	}
	data, err := json.Marshal(s)
	if err != nil {
		t.Fatal(err)
	}
	var control State
	if err := json.Unmarshal(data, &control); err != nil {
		t.Fatal(err)
	}
	at := u.Path[len(u.Path)-1]
	if err := control.Order("blue", u.ID, at); err != nil {
		t.Fatal(err)
	}
	fresh := campaignUnit(t, &control, u.ID)
	t.Logf("Minute %d b21 at (%d,%d) -> (%d,%d), automatic=%d manual=%d",
		s.Minute, u.At%84+1, u.At/84+1, at%84+1, at/84+1, len(u.Path), len(fresh.Path))
	if !slices.Contains(fresh.Path, bridge) || !slices.Contains(u.Path, bridge) {
		t.Error("The reopened bridge should be used without repeating the order")
	}
}

func campaignControl(t *testing.T, s *State) {
	// 引擎按阵营串行处理两名指挥员的命令。甲画线，乙调走一支预备队，甲恢复计划。
	front := campaignLine(31, 35)
	campaignCommand(t, s, "blue", ArmyOrder{ArmyID: 3, Action: "defend", Line: front, UnitIDs: []string{"b11", "b12", "b13"}})
	campaignCommand(t, s, "blue", ArmyOrder{ArmyID: 3, Action: "appoint", General: 2})
	ally := s.ViewFor("blue")
	if a := ally.armySlot("blue", 3); a == nil || a.General != 2 || !slices.Equal(a.Front, front) {
		t.Fatal("Second commander did not receive the shared plan")
	}
	manualAt := campaignCell(38, 36)
	if err := s.Order("blue", "b12", manualAt); err != nil {
		t.Fatal(err)
	}
	advance(t, s, 60)
	view := s.ViewFor("blue")
	a := view.armySlot("blue", 3)
	if a == nil || !slices.Equal(a.Manual, []string{"b12"}) || campaignUnit(t, view, "b12").At != manualAt {
		t.Fatal("Replanning displaced the manual detachment")
	}
	if _, ok := a.Targets["b12"]; ok || campaignUnit(t, view, "b11").At == campaignCell(37, 33) {
		t.Fatal("Manual control affected the wrong members")
	}
	campaignCommand(t, s, "blue", ArmyOrder{ArmyID: 3, Action: "resume"})
	advance(t, s, 240)
	view = s.ViewFor("blue")
	a = view.armySlot("blue", 3)
	if a == nil || len(a.Manual) != 0 {
		t.Fatal("Resume retained manual overrides")
	}
	for _, id := range []string{"b11", "b12"} {
		u := campaignUnit(t, view, id)
		if u.General != 2 || !slices.Contains(front, u.At) || u.Stance != "dig" || u.Until > s.Minute {
			t.Errorf("Resume failed to redeploy %s: %+v", id, u)
		}
	}
}

func campaignFog(t *testing.T, m Scenario) {
	// 先让敌人实际走出视野，再比较其原地驻防和继续向北两种走法。
	stay, march := New(m), New(m)
	origin, hidden := campaignCell(71, 24), campaignCell(71, 22)
	for _, s := range []*State{stay, march} {
		if !s.ViewFor("blue").Visible[origin] || s.ViewFor("blue").Visible[hidden] {
			t.Fatal("Expected a visible outpost and a hidden rear position")
		}
		if err := s.Order("red", "r20", hidden); err != nil {
			t.Fatal(err)
		}
		advance(t, s, 32)
		if campaignUnit(t, s, "r20").At != hidden {
			t.Fatal("Enemy did not leave sight")
		}
	}
	campaignCommand(t, stay, "red", ArmyOrder{ArmyID: 1, Action: "defend", Line: []int{hidden}, UnitIDs: []string{"r20"}})
	campaignCommand(t, march, "red", ArmyOrder{ArmyID: 1, Action: "attack", Line: []int{campaignCell(71, 20)}, UnitIDs: []string{"r20"}})
	check := func() {
		t.Helper()
		left, right := stay.ViewFor("blue"), march.ViewFor("blue")
		if !reflect.DeepEqual(left, right) || left.Intel != nil {
			t.Fatalf("Hidden movement changed the blue view at minute %d", stay.Minute)
		}
		for _, u := range left.Units {
			if u.Side == "red" && (!left.Visible[u.At] || u.At == origin || u.ID == "r20") {
				t.Fatalf("Invalid visible marker: %+v", u)
			}
		}
	}
	check()
	for range 32 {
		advance(t, stay, 1)
		advance(t, march, 1)
		check()
	}
	if campaignUnit(t, stay, "r20").At != hidden || campaignUnit(t, march, "r20").At != campaignCell(71, 20) {
		t.Fatal("Comparison requires different hidden enemy positions")
	}
	for _, s := range []*State{stay, march} {
		campaignCommand(t, s, "blue", ArmyOrder{ArmyID: 2, Action: "attack", UnitIDs: []string{"b20", "b21"}, Line: []int{hidden}})
	}
	check()
	plan := stay.ViewFor("blue").armySlot("blue", 2)
	if plan == nil || len(plan.Targets) != 2 || plan.Targets["b20"] != hidden && plan.Targets["b21"] != hidden {
		t.Fatal("Missing blue attack assignments in fog")
	}
	t.Logf("Minute %d identical blue views and targets: %v", stay.Minute, plan.Targets)
}
