package engine

import (
	"encoding/json"
	"fmt"
	"math"
	"reflect"
	"strings"
	"testing"
)

func musterBoard() Scenario {
	m := testBoard()
	for _, at := range []int{1, 2, 3} {
		m.Cells[at] = Cell{Terrain: "town", Objective: true, Owner: "blue"}
		m.Cells[47-at] = Cell{Terrain: "town", Objective: true, Owner: "red"}
	}
	return m
}

func startMuster(t *testing.T, s *State, side string, at int) {
	t.Helper()
	if err := s.Tactic(side, "town", "recruit", at); err != nil {
		t.Fatal(err)
	}
}

func TestMusterAndCasualtyInSameMinute(t *testing.T) {
	m := testBoard()
	for at := 8; at < len(m.Cells); at++ {
		m.Cells[at] = Cell{Terrain: "river"}
	}
	m.Cells[0] = Cell{Terrain: "town", Owner: "blue", Objective: true}
	m.Cells[7] = Cell{Terrain: "town", Owner: "red", Objective: true}
	m.Units[0].At, m.Units[1].At = 5, 7
	blocker := m.Units[1]
	blocker.At, blocker.ID, blocker.HP = 4, "screen", 1
	m.Units = append(m.Units, blocker)
	s := New(m)
	startMuster(t, s, "blue", 0)
	if !s.Units[0].CutOff {
		t.Fatal("Enemy must block the only supply route")
	}
	s.Minute = 44
	s.Step("")
	if len(s.Units) != 3 || s.Units[2].At != 0 || s.Units[0].CutOff {
		t.Fatal("Simultaneous reinforcements and losses delayed supply restoration")
	}
}

func TestMusterLifecycle(t *testing.T) {
	s := New(musterBoard())
	before := s.ViewFor("red")
	startMuster(t, s, "blue", 1)
	if !reflect.DeepEqual(before, s.ViewFor("red")) || len(s.ViewFor("blue").Musters) != 1 {
		t.Fatal("Recruitment disclosure or missing friendly queue")
	}
	advance(t, s, 44)
	if len(s.Units) != 2 || s.Musters[0] != (Muster{Side: "blue", At: 1, Until: 45, ReadyAt: 180}) {
		t.Fatal("Unexpected training state")
	}
	data, err := json.Marshal(s)
	if err != nil {
		t.Fatal(err)
	}
	var restored State
	if err := json.Unmarshal(data, &restored); err != nil {
		t.Fatal(err)
	}
	s = &restored
	advance(t, s, 1)
	if len(s.Units) != 3 || s.Musters[0].Until != 0 || s.Musters[0].ReadyAt != 180 {
		t.Fatal("Missing reinforcement or cooldown")
	}
	u := s.Units[2]
	if u.At != 1 || u.Kind != "infantry" || u.Side != "blue" || !unitID.MatchString(u.ID) ||
		u.HP != 70 || u.Morale != 75 || u.Supply != 80 || u.XP != 0 || u.General != 0 {
		t.Fatalf("Unexpected reinforcement: %+v", u)
	}
	if len(s.ViewFor("red").Events) != len(before.Events) || len(s.ViewFor("red").Units) != 1 {
		t.Fatal("Remote reinforcement leaked to the opponent")
	}
	s.Units = s.Units[:2]
	advance(t, s, 134)
	if err := s.Recruit("blue", 1); err == nil || err.Error() != "Town on cooldown" {
		t.Fatal("Cooldown expired too early")
	}
	advance(t, s, 1)
	if len(s.Musters) != 0 {
		t.Fatal("Expired cooldown retained")
	}
	startMuster(t, s, "blue", 1)
	advance(t, s, 45)
	if len(s.Units) != 3 || s.Units[2].ID == u.ID {
		t.Fatal("Replacement reused a lost unit ID")
	}
}

func TestMusterOrdersAndLimits(t *testing.T) {
	m := musterBoard()
	m.Cells[4] = Cell{Terrain: "town"}
	m.Cells[5] = Cell{Terrain: "town", Objective: true}
	m.Cells[6] = Cell{Terrain: "plain", Objective: true, Owner: "blue"}
	s := New(m)
	startMuster(t, s, "blue", 1)
	startMuster(t, s, "blue", 2)
	for _, tc := range []struct {
		side string
		at   int
		want string
	}{
		{"blue", -1, "Invalid target"}, {"blue", len(m.Cells), "Invalid target"},
		{"blue", 4, "Not your town"}, {"blue", 5, "Not your town"}, {"blue", 6, "Not your town"},
		{"red", 1, "Not your town"}, {"", 5, "Not your town"},
		{"blue", 1, "Town already recruiting"}, {"blue", 3, "Recruitment limit reached"},
	} {
		before, _ := json.Marshal(s)
		err := s.Recruit(tc.side, tc.at)
		after, _ := json.Marshal(s)
		if err == nil || err.Error() != tc.want || string(before) != string(after) {
			t.Fatalf("Invalid rejection for %q at %d: %v", tc.side, tc.at, err)
		}
	}
	startMuster(t, s, "red", 46)
	startMuster(t, s, "red", 45)
	advance(t, s, 45)
	if len(s.Units) != 6 {
		t.Fatal("Concurrent training failed")
	}
	startMuster(t, s, "blue", 3)
}

func TestMusterBlockedAndReleased(t *testing.T) {
	m := musterBoard()
	m.Cells[0] = Cell{Terrain: "town", Objective: true, Owner: "blue"}
	m.Cells[1].Owner = "red"
	m.Cells[8] = Cell{Terrain: "river"}
	s := New(m)
	startMuster(t, s, "blue", 0)
	advance(t, s, 45)
	events := len(s.Events)
	advance(t, s, 136)
	if len(s.Units) != 2 || len(s.Musters) != 1 || s.Musters[0].Until != 45 || len(s.Events) != events {
		t.Fatal("Blocked deployment lost its queue, occupied a hostile objective or repeated a report")
	}
	if err := s.Recruit("blue", 0); err == nil || err.Error() != "Town already recruiting" {
		t.Fatal("Blocked training accepted a duplicate order")
	}
	s.Cells[8] = Cell{Terrain: "plain"}
	advance(t, s, 1)
	if len(s.Units) != 3 || s.Units[2].At != 8 || len(s.Musters) != 0 {
		t.Fatal("Delayed reinforcement failed to deploy into an open neighbor")
	}
	// 开训、等待和最终部署仍各自产生一条战报，部署位置跟随实际落点。
	checkReportLocations(t, s, "blue", "recruit", 0, 0, 8)
	checkReportLocations(t, s, "red", "recruit")
	startMuster(t, s, "blue", 0)
}

func TestMusterCaptureAndElimination(t *testing.T) {
	for _, elapsed := range []int{44, 45} {
		s := New(musterBoard())
		startMuster(t, s, "blue", 3)
		advance(t, s, elapsed)
		if elapsed == 45 {
			s.Units[2].At = 11
		}
		before := s.musterStrength("blue")
		s.Units[1].At = 3
		advance(t, s, 1)
		if len(s.Musters) != 0 || s.Cells[3].Owner != "red" || s.musterStrength("blue") != before {
			t.Fatal("Capture failed to clear the old town record")
		}
		startMuster(t, s, "red", 3)
	}
	s := New(musterBoard())
	startMuster(t, s, "blue", 1)
	advance(t, s, 44)
	s.Units = s.Units[1:]
	advance(t, s, 1)
	if s.Winner != "red" || len(s.Units) != 1 || len(s.Musters) != 0 {
		t.Fatal("Recruitment reversed elimination")
	}
	if err := s.Recruit("blue", 1); err == nil || err.Error() != "Game over" {
		t.Fatal("Recruitment allowed after victory")
	}
}

func TestMusterCapacity(t *testing.T) {
	m := wideField(12, 10)
	m.Cells[0].Terrain = "town"
	m.Cells[1] = Cell{Terrain: "town", Objective: true, Owner: "blue"}
	for i := 1; i <= 32; i++ {
		u := m.Units[1]
		u.ID, u.At = fmt.Sprintf("r%d", i), 119-i
		m.Units = append(m.Units, u)
		if i <= 30 {
			u.ID, u.At, u.Side = fmt.Sprintf("b%d", i), i+1, "blue"
			m.Units = append(m.Units, u)
		}
	}
	// 旧剧本允许单方超过三十二支。满图时也不能通过回执推断敌方人数。
	s := New(m)
	startMuster(t, s, "blue", 1)
	if err := s.Recruit("blue", 0); err == nil || err.Error() != "Unit limit reached" {
		t.Fatal("Training did not reserve the last army slot")
	}
	s.Minute = 45
	s.resolveMusters()
	if len(s.Units) != 64 || s.Musters[0].Until == 0 {
		t.Fatal("Exceeded global unit cap")
	}
	s.Units = s.Units[:63]
	s.Minute++
	s.resolveMusters()
	if len(s.Units) != 64 || s.musterStrength("blue") != 32 || s.Musters[0].Until != 0 {
		t.Fatal("Failed to fill the last slot")
	}
}

func TestMusterMapNumber(t *testing.T) {
	s := New(musterBoard())
	s.Units[0].ID = "friendly01"
	s.Units[1].ID = "opponent2"
	if s.musterNumber("blue") != 2 {
		t.Fatal("Friendly number conflicts or enemy number affected assignment")
	}
	m := Muster{Side: "blue", At: 96*64 - 1, ReadyAt: math.MaxInt}
	id := s.musterID(m, 32)
	if !unitID.MatchString(id) || !strings.HasSuffix(id, "_32") {
		t.Fatal("Invalid reinforcement identifier at maximum map and clock limits")
	}
}

func TestMusterInvalidSaves(t *testing.T) {
	s := New(musterBoard())
	s.Minute = 45
	first := Muster{Side: "blue", At: 1, Until: 45, ReadyAt: 180}
	for i, records := range [][]Muster{
		{first, first},
		{first, {Side: "blue", At: 2, Until: 45, ReadyAt: 180}, {Side: "blue", At: 3, Until: 45, ReadyAt: 180}},
		{{Side: "blue", At: 46, Until: 45, ReadyAt: 180}},
		{{Side: "blue", At: -1, Until: 45, ReadyAt: 180}},
		{{Side: "blue", At: 1, Until: 46, ReadyAt: 180}},
		{{Side: "red", At: 46, Until: 45, ReadyAt: 179}},
		{{Side: "blue", At: 1, Until: 0, ReadyAt: 181}},
		{{Side: "blue", At: 1, Until: 100, ReadyAt: 235}},
		{{Side: "blue", At: 1, Until: 60, ReadyAt: 180, Kind: "cavalry"}},
		{{Side: "blue", At: 1, Until: 45, ReadyAt: 180, Kind: "unknown"}},
	} {
		s.Musters = records
		if s.validMusters() || ValidateState(s) == nil {
			t.Fatalf("Invalid muster save %d accepted", i)
		}
	}
}
