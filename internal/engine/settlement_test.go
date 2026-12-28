package engine

import (
	"encoding/json"
	"math"
	"reflect"
	"slices"
	"strings"
	"testing"
)

func settlementInt(n int) *int { return &n }

func settlementStart(t *testing.T, m Scenario, options *Settlement) *State {
	t.Helper()
	s, err := NewWithSettlement(m, options)
	if err != nil {
		t.Fatal(err)
	}
	if err := ValidateState(s); err != nil {
		t.Fatal(err)
	}
	return s
}

func TestSettlementLegacySaveAndCreation(t *testing.T) {
	for _, m := range []Scenario{testBoard(), victoryField()} {
		defaults := defaultSettlement(m.VictoryTarget)
		options := &Settlement{ScoreTarget: &defaults.scoreTarget, HoldMinutes: &defaults.holdMinutes, TimeLimit: &defaults.timeLimit}
		for _, requested := range []*Settlement{nil, {}, options} {
			s := settlementStart(t, m, requested)
			raw, err := json.Marshal(s)
			if err != nil || strings.Contains(string(raw), `"settlement"`) || !reflect.DeepEqual(s, New(m)) {
				t.Fatalf("Default creation changed a legacy game: %v", err)
			}
			var saved State
			if err := json.Unmarshal(raw, &saved); err != nil {
				t.Fatal(err)
			}
			if err := ValidateState(&saved); err != nil || saved.Settlement.resolve(saved.VictoryTarget) != defaults {
				t.Fatalf("Legacy save lost defaults: %v", err)
			}
		}
	}
	m := testBoard()
	m.Cells[27].Owner = "red"
	if s, err := NewWithSettlement(m, &Settlement{ScoreTarget: settlementInt(1)}); err == nil || s != nil {
		t.Fatal("Allowed red to win at creation")
	}
	m.Units = nil
	if s, err := NewWithSettlement(m, nil); err == nil || s != nil {
		t.Fatal("Creation bypassed scenario validation")
	}
}

func TestSettlementPauseSnapshotsAndRestore(t *testing.T) {
	options := &Settlement{ScoreTarget: settlementInt(8), TimeLimit: settlementInt(25)}
	s := settlementStart(t, victoryField(), options)
	*options.ScoreTarget, *options.TimeLimit = 0, 1
	issue(t, s, 0, 1)
	advance(t, s, 24)
	if s.VictoryTarget != 7 || s.VictoryPoints("blue") != 7 || s.Winner != "" || s.Minute != 24 {
		t.Fatal("Campaign mode changed or the original score target ended the game")
	}
	// 暂停时房间不推进战场分钟，重发视图与保存、恢复也不能推进时钟。
	for _, side := range []string{"blue", "red", "viewer"} {
		v := s.ViewFor(side)
		if v.Settlement.resolve(v.VictoryTarget) != (settlementRules{scoreTarget: 8, timeLimit: 25}) || v.Minute != 24 {
			t.Fatalf("Missing public settings for %s", side)
		}
		*v.Settlement.TimeLimit, *v.Settlement.ScoreTarget = 1, 7
	}
	raw, err := json.Marshal(s)
	if err != nil {
		t.Fatal(err)
	}
	var restored State
	if err := json.Unmarshal(raw, &restored); err != nil {
		t.Fatal(err)
	}
	if err := ValidateState(&restored); err != nil || restored.Minute != 24 || restored.Winner != "" {
		t.Fatalf("Invalid resumed game: %v", err)
	}
	advance(t, &restored, 1)
	verifyVictory(t, &restored, "blue", "战场时限25分钟")
	for _, side := range []string{"blue", "red", "viewer"} {
		v := restored.ViewFor(side)
		if !reflect.DeepEqual(v.Settlement, s.Settlement) || !strings.Contains(v.Events[len(v.Events)-1].Text, "战场时限25分钟") {
			t.Fatalf("Missing public deadline result for %s", side)
		}
	}
}

func TestSettlementSameMinute(t *testing.T) {
	for _, tc := range []struct {
		blue, red int
		target    int
		winner    string
		reason    string
	}{
		{1, 27, 6, "draw", "胜利点达标"},
		{1, 27, 0, "red", "被迫投降"},
		{28, 27, 0, "draw", "双方同时占领"},
		{2, 47, 6, "blue", "达到6分目标"},
		{0, 46, 0, "red", "战场时限1分钟"},
	} {
		s := settlementStart(t, victoryField(), &Settlement{TimeLimit: settlementInt(1), ScoreTarget: settlementInt(tc.target)})
		s.Units[0].At, s.Units[1].At = tc.blue, tc.red
		advance(t, s, 1)
		verifyVictory(t, s, tc.winner, tc.reason)
	}
	s := settlementStart(t, victoryField(), &Settlement{TimeLimit: settlementInt(1)})
	s.Units = s.Units[1:]
	s.Cells[1].Owner = "blue"
	advance(t, s, 1)
	verifyVictory(t, s, "red", "全歼")
}

func TestSettlementSimultaneousArrivalAndSurrender(t *testing.T) {
	s := settlementStart(t, victoryField(), &Settlement{TimeLimit: settlementInt(24)})
	issue(t, s, 0, 1)
	issue(t, s, 1, 46)
	advance(t, s, 24)
	verifyVictory(t, s, "draw", "各控制4分")
	s = settlementStart(t, victoryField(), &Settlement{ScoreTarget: settlementInt(0), TimeLimit: settlementInt(25)})
	issue(t, s, 0, 1)
	advance(t, s, 24)
	if s.Winner != "" || s.VictoryPoints("blue") != 7 {
		t.Fatal("Disabled score target ended the game")
	}
	if err := s.Surrender("blue"); err != nil {
		t.Fatal(err)
	}
	verifyVictory(t, s, "red", "主动投降")
}

func TestSettlementLegacyClocks(t *testing.T) {
	m := testBoard()
	m.Cells[27].Owner = "blue"
	s := settlementStart(t, m, &Settlement{HoldMinutes: settlementInt(150), TimeLimit: settlementInt(150)})
	advance(t, s, 149)
	if s.Winner != "" || s.HoldMinutes != 149 {
		t.Fatal("Custom hold ended at the original threshold")
	}
	advance(t, s, 1)
	if s.Winner != "blue" || !strings.Contains(s.Events[len(s.Events)-1].Text, "连续控制过半据点150分钟") {
		t.Fatal("Deadline took priority over the majority timer")
	}
	s = settlementStart(t, m, &Settlement{HoldMinutes: settlementInt(0), TimeLimit: settlementInt(125)})
	advance(t, s, 125)
	if s.Minute != 125 || s.HoldSide != "" || s.HoldMinutes != 0 || s.Winner != "blue" ||
		!strings.Contains(s.Events[len(s.Events)-1].Text, "战场时限125分钟") {
		t.Fatal("Disabled hold interfered with deadline scoring")
	}
	m.Cells[1].Objective, m.Cells[46].Objective = true, true
	s = settlementStart(t, m, &Settlement{ScoreTarget: settlementInt(2), TimeLimit: settlementInt(25)})
	issue(t, s, 0, 1)
	advance(t, s, 24)
	if s.VictoryTarget != 0 || s.Winner != "blue" || !strings.Contains(s.Events[len(s.Events)-1].Text, "达到2分目标") {
		t.Fatal("Legacy map did not finish on the first condition")
	}
}

func TestSettlementDefaults(t *testing.T) {
	for _, tc := range []struct {
		target int
		raw    string
		want   settlementRules
		wire   string
	}{
		{0, "null", settlementRules{holdMinutes: 120}, "null"},
		{0, `{"holdMinutes":120,"timeLimit":0,"scoreTarget":0}`, settlementRules{holdMinutes: 120}, "null"},
		{70, `{"scoreTarget":70}`, settlementRules{scoreTarget: 70}, "null"},
		{70, `{"scoreTarget":0,"timeLimit":90}`, settlementRules{timeLimit: 90}, `{"scoreTarget":0,"timeLimit":90}`},
		{0, `{"holdMinutes":0}`, settlementRules{}, `{"holdMinutes":0}`},
		{0, `{"scoreTarget":3,"timeLimit":200}`, settlementRules{scoreTarget: 3, timeLimit: 200, holdMinutes: 120}, `{"scoreTarget":3,"timeLimit":200}`},
	} {
		var options *Settlement
		if err := json.Unmarshal([]byte(tc.raw), &options); err != nil {
			t.Fatal(err)
		}
		got := options.normalized(tc.target)
		raw, err := json.Marshal(got)
		if err != nil || string(raw) != tc.wire || got.resolve(tc.target) != tc.want {
			t.Fatalf("Unexpected rules for %s: %s, %v", tc.raw, raw, err)
		}
	}
}

func TestSettlementOpening(t *testing.T) {
	m := victoryField()
	m.Units[0].At = 2
	before := slices.Clone(m.Cells)
	for _, score := range []int{-1, 1, 5, 6, 11, math.MaxInt} {
		if CheckSettlement(m, &Settlement{ScoreTarget: settlementInt(score)}) == nil {
			t.Fatalf("Accepted invalid opening threshold %d", score)
		}
	}
	for _, score := range []int{0, 7, 8, 10} {
		if err := CheckSettlement(m, &Settlement{ScoreTarget: settlementInt(score)}); err != nil {
			t.Fatalf("Rejected legal threshold %d: %v", score, err)
		}
	}
	if !slices.Equal(m.Cells, before) || m.VictoryTarget != 7 {
		t.Fatal("Checking the opening mutated the scenario")
	}
	if CheckSettlement(m, &Settlement{HoldMinutes: settlementInt(1)}) == nil {
		t.Fatal("Accepted a majority timer for a weighted map")
	}
	m = testBoard()
	m.Cells[0].Objective = true
	m.Cells[1] = Cell{Terrain: "plain", Owner: "blue", Objective: true}
	if CheckSettlement(m, &Settlement{ScoreTarget: settlementInt(2)}) == nil {
		t.Fatal("Ignored the opening capture on a legacy map")
	}
	if err := CheckSettlement(m, &Settlement{ScoreTarget: settlementInt(3)}); err != nil {
		t.Fatal(err)
	}
	for _, limit := range []int{-1, math.MaxInt} {
		if CheckSettlement(m, &Settlement{HoldMinutes: settlementInt(limit)}) == nil ||
			CheckSettlement(m, &Settlement{TimeLimit: settlementInt(limit)}) == nil {
			t.Fatal("Accepted invalid clock bounds")
		}
	}
}

func TestSettlementDeadlinePriority(t *testing.T) {
	s := New(victoryField())
	r := settlementRules{timeLimit: 60}
	s.Minute = 59
	s.Cells[1].Owner = "blue"
	if r.outcome(s) != "" {
		t.Fatal("Disabled score target still active")
	}
	s.Minute = 60
	if r.outcome(s) != "blue" {
		t.Fatal("Higher score did not win at the deadline")
	}
	s.Cells[27].Owner = "red"
	if r.outcome(s) != "red" {
		t.Fatal("Timeout overrode headquarters capture")
	}
	r.scoreTarget = 6
	if r.outcome(s) != "draw" {
		t.Fatal("Timeout overrode simultaneous score and headquarters victories")
	}
	s.Units = s.Units[:1]
	if r.outcome(s) != "blue" {
		t.Fatal("Elimination must win before any objective result")
	}
	s = New(victoryField())
	s.Minute = 60
	if r.outcome(s) != "draw" {
		t.Fatal("Equal scores did not draw at the deadline")
	}
	s.Cells[46].Owner = "red"
	r.scoreTarget = 0
	if r.outcome(s) != "red" {
		t.Fatal("Higher red score did not win at the deadline")
	}
}

func TestSettlementStoredResults(t *testing.T) {
	s := New(victoryField())
	s.Settlement = &Settlement{TimeLimit: settlementInt(25), ScoreTarget: settlementInt(8)}
	s.Minute, s.Cells[1].Owner = 24, "blue"
	if err := ValidateState(s); err != nil {
		t.Fatalf("Original score target must not end a custom game: %v", err)
	}
	s.Minute = 25
	if ValidateState(s) == nil {
		t.Fatal("Missing terminal result at the deadline accepted")
	}
	s.Winner = "blue"
	if err := ValidateState(s); err != nil {
		t.Fatal(err)
	}
	s.Surrendered = "red"
	if ValidateState(s) == nil {
		t.Fatal("Accepted surrender after the game had ended")
	}
	s.Minute, s.Surrendered = 26, ""
	if ValidateState(s) == nil {
		t.Fatal("Accepted clock beyond the deadline")
	}
	s = New(testBoard())
	s.Cells[27].Owner, s.Minute = "blue", 151
	s.Settlement = &Settlement{HoldMinutes: settlementInt(150)}
	s.HoldSide, s.HoldMinutes, s.Winner = "blue", 150, "blue"
	if err := ValidateState(s); err != nil {
		t.Fatalf("Long custom hold rejected: %v", err)
	}
	s.HoldMinutes++
	if ValidateState(s) == nil {
		t.Fatal("Accepted elapsed hold beyond the custom threshold")
	}
	s.HoldMinutes = 150
	*s.Settlement.HoldMinutes = 0
	if ValidateState(s) == nil {
		t.Fatal("Accepted running clock for disabled hold")
	}
	s = New(victoryField())
	for _, invalid := range []*Settlement{
		{TimeLimit: settlementInt(-1)},
		{HoldMinutes: settlementInt(1)},
		{ScoreTarget: settlementInt(5)},
		{ScoreTarget: settlementInt(11)},
	} {
		s.Settlement = invalid
		if ValidateState(s) == nil {
			t.Fatal("Accepted invalid settlement in saved state")
		}
	}
}
