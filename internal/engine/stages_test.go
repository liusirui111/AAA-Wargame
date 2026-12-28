package engine

import (
	"maps"
	"reflect"
	"slices"
	"testing"
)

func stageOrder(t *testing.T, s *State, action string, line ...int) {
	t.Helper()
	sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 1, Action: action, Line: line})
}

func TestStagesQueueAndDoctrine(t *testing.T) {
	s := New(commandField())
	sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 1, Action: "form", UnitIDs: []string{"b", "reserve"}})
	a := &s.Armies[0]
	stageOrder(t, s, "doctrine-assault")
	if a.Doctrine != "assault" {
		t.Fatal("Idle army did not retain doctrine")
	}
	reject := func(cmd ArmyOrder, message string) {
		cmd.ArmyID = 1
		rejectArmyMutation(t, s, message, func() error { return s.CommandArmy("blue", cmd) })
	}
	reject(ArmyOrder{Action: "queue-attack", Line: []int{1}}, "No active plan")
	stageOrder(t, s, "attack", 2)
	if err := s.Order("blue", "reserve", 17); err != nil {
		t.Fatal(err)
	}
	advance(t, s, 3)
	reject(ArmyOrder{Action: "next-stage"}, "No queued stage")
	reject(ArmyOrder{Action: "undo-stage"}, "No queued stage")
	reject(ArmyOrder{Action: "queue-defend", Line: []int{0, 2}}, "Invalid line")
	reject(ArmyOrder{Action: "queue-attack", Line: []int{0, 1, 0}}, "Invalid line")
	reject(ArmyOrder{Action: "queue-attack", Line: []int{1}, UnitIDs: []string{"b"}}, "Invalid army order")
	reject(ArmyOrder{Action: "queue-defend", Line: []int{1}, General: 1}, "Invalid army order")
	reject(ArmyOrder{Action: "doctrine-balanced", Line: []int{1}}, "Invalid army order")
	reject(ArmyOrder{Action: "doctrine-assault", UnitIDs: []string{"b"}}, "Invalid army order")
	reject(ArmyOrder{Action: "undo-stage", General: 1}, "Invalid army order")
	reject(ArmyOrder{Action: "next-stage", Line: []int{1}}, "Invalid army order")
	units := slices.Clone(s.Units)
	targets := maps.Clone(a.Targets)
	line := []int{3, 4}
	stageOrder(t, s, "queue-defend", line...)
	line[0] = 6
	stageOrder(t, s, "queue-attack", 5)
	stageOrder(t, s, "queue-attack", 6)
	reject(ArmyOrder{Action: "queue-attack", Line: []int{7}}, "Stage queue full")
	stageOrder(t, s, "undo-stage")
	stageOrder(t, s, "doctrine-careful")
	if a.Doctrine != "careful" || len(a.Queue) != 2 || !slices.Equal(a.Queue[0].Line, []int{3, 4}) ||
		a.Queue[1].Line[0] != 5 || !maps.Equal(a.Targets, targets) || !reflect.DeepEqual(units, s.Units) ||
		!slices.Equal(a.Manual, []string{"reserve"}) || !slices.Equal(a.Offensive, []int{2}) {
		t.Fatal("Pending orders modified the current plan or retained caller data")
	}
	stageOrder(t, s, "pause")
	stageOrder(t, s, "queue-defend", 7)
	reject(ArmyOrder{Action: "next-stage"}, "Plan is paused")
	s.advanceStage(a)
	if len(a.Queue) != 3 {
		t.Fatal("Paused plan changed stage")
	}
	stageOrder(t, s, "undo-stage")
	stageOrder(t, s, "resume")
	stageOrder(t, s, "next-stage")
	if a.Mode != "defend" || !slices.Equal(a.Front, []int{3, 4}) || len(a.Offensive) != 0 || len(a.Queue) != 1 {
		t.Fatal("Manual advance did not activate first queued line")
	}
	stageOrder(t, s, "attack", 1)
	if a.Queue != nil || a.Doctrine != "careful" {
		t.Fatal("Redraw must clear only pending stages")
	}
	stageOrder(t, s, "queue-defend", 3)
	stageOrder(t, s, "clear")
	if a.Queue != nil || a.Doctrine != "careful" {
		t.Fatal("Clearing plan damaged doctrine or retained stages")
	}
	stageOrder(t, s, "doctrine-balanced")
	if a.Doctrine != "" {
		t.Fatal("Balanced doctrine must use the old save default")
	}
}

func TestStagesProtectIndependentOrders(t *testing.T) {
	for _, manual := range []bool{false, true} {
		s, a := deploymentField(0, 2, 4, 6)
		a.Front = []int{0}
		a.Queue = []ArmyStage{{Mode: "attack", Line: []int{16}}}
		a.Manual = []string{"p1"}
		s.Units[1].setPath([]int{3})
		s.Units[1].Progress = .5
		s.Units[2].Stance, s.Units[2].Aim, s.Units[2].Until = "withdraw", 5, 24
		s.Units[2].setPath([]int{5})
		s.Units[3].RegroupUntil = 20
		before := slices.Clone(s.Units[1:4])
		if manual {
			stageOrder(t, s, "next-stage")
		} else {
			s.advanceStage(a)
			s.deployArmy(a)
		}
		if !reflect.DeepEqual(before, s.Units[1:4]) || !slices.Equal(a.Manual, []string{"p1"}) ||
			len(a.Targets) != 1 || a.Targets["p0"] != 16 || a.Mode != "attack" || len(a.Queue) != 0 {
			t.Fatalf("Independent orders changed during stage transition, manual=%v", manual)
		}
	}
}

func TestStagesReadiness(t *testing.T) {
	for _, tc := range []struct {
		name string
		edit func(*State, *Army)
		want bool
	}{
		{"assigned only", func(s *State, a *Army) { a.Front = []int{16, 17, 18} }, false},
		{"minority", func(s *State, a *Army) { a.Front = []int{0} }, false},
		{"majority", func(s *State, a *Army) { a.Front = []int{0, 1} }, true},
		{"unsecured objective", func(s *State, a *Army) { s.Cells[3].Objective = true }, false},
		{"visible enemy", func(s *State, a *Army) { s.Units[3].At = 4 }, false},
		{"hidden enemy", func(s *State, a *Army) { s.Units[3].At = 6 }, true},
		{"close combat", func(s *State, a *Army) { s.Units[1].Fighting = true }, false},
		{"support", func(s *State, a *Army) {
			s.Units[1].Kind, s.Units[2].Kind = "artillery", "artillery"
			s.Units[1].At, s.Units[2].At = 16, 17
		}, true},
		{"guns only", func(s *State, a *Army) {
			for i := range 3 {
				s.Units[i].Kind = "artillery"
			}
		}, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s, a := deploymentField(0, 1, 2)
			a.Front = []int{0, 1, 2, 3, 4, 5, 6}
			a.Targets = map[string]int{"p0": 16, "p1": 17, "p2": 18}
			a.Queue = []ArmyStage{{Mode: "attack", Line: []int{8}}, {Mode: "defend", Line: []int{9}}}
			tc.edit(s, a)
			before := len(s.Events)
			s.advanceStage(a)
			if (a.Mode == "attack") != tc.want {
				t.Fatalf("Unexpected stage readiness for %s", tc.name)
			}
			if tc.want && (len(a.Queue) != 1 || len(s.Events) != before+1 || s.Events[before].Audience != "blue") {
				t.Fatal("Expected one transition with one private report")
			}
			if !tc.want && (len(a.Queue) != 2 || len(s.Events) != before) {
				t.Fatal("Premature transition modified the queue or reports")
			}
		})
	}
}

func TestStagesSequentialObjectives(t *testing.T) {
	s, a := deploymentField(0)
	s.Cells[0].Objective, s.Cells[0].Owner = true, "blue"
	s.Cells[1].Objective = true
	a.Mode, a.Offensive = "attack", []int{0, 1}
	a.Targets = map[string]int{"p0": 0}
	a.Queue = []ArmyStage{{Mode: "attack", Line: []int{2}}}
	s.advanceStage(a)
	s.deployArmy(a)
	if len(a.Queue) != 1 || !slices.Equal(s.Units[0].Path, []int{1}) {
		t.Fatal("Unit failed to move from captured objective to remaining objective")
	}
	advance(t, s, 24)
	if s.Cells[1].Owner != "blue" || len(a.Queue) != 1 {
		t.Fatal("Stage changed before the next deployment cycle")
	}
	s.advanceStage(a)
	s.deployArmy(a)
	if len(a.Queue) != 0 || !slices.Equal(a.Front, []int{0, 1}) || !slices.Equal(s.Units[0].Path, []int{2}) {
		t.Fatal("Attack did not continue from the secured line")
	}
}

func TestStagesFriendlyBridge(t *testing.T) {
	s, a := deploymentField(0, 1)
	a.Members = a.Members[:1]
	a.Front = []int{1}
	s.Cells[1].Terrain = "bridge"
	a.Queue = []ArmyStage{{Mode: "attack", Line: []int{2}}}
	s.advanceStage(a)
	if len(a.Queue) != 1 {
		t.Fatal("Friendly occupation alone triggered a transition")
	}
	s.deployArmy(a)
	s.advanceStage(a)
	if len(a.Queue) != 0 {
		t.Fatal("Standing reserves were blocked by a friendly bridge garrison")
	}
}
