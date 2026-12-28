package engine

import (
	"reflect"
	"testing"
)

func TestStageProgressPrivateAndConsistent(t *testing.T) {
	s, a := deploymentField(0, 1, 2)
	a.Front = []int{0, 1, 2, 3, 4, 5, 6}
	a.Queue = []ArmyStage{{Mode: "attack", Line: []int{8}}}
	report := func(want string) StageProgress {
		t.Helper()
		blue := s.ViewFor("blue")
		p := blue.Armies[0].Progress
		if p == nil || p.Reason != want || a.Progress != nil || len(s.ViewFor("red").Armies) != 0 || len(s.ViewFor("").Armies) != 0 {
			t.Fatalf("Expected private stage report %s, got %+v", want, p)
		}
		return *p
	}
	ready := report("ready")
	if ready.Ready != 3 || ready.Need != 2 {
		t.Fatalf("Wrong numbers: %+v", ready)
	}
	s.Units[3].At = 6
	if !reflect.DeepEqual(ready, report("ready")) {
		t.Fatal("Unseen unit affected readiness")
	}
	s.Units[3].At = 4
	contact := report("contact")
	if contact.At == nil || *contact.At != 4 {
		t.Fatalf("Contact missing: %+v", contact)
	}
	s.Cells[3].Objective = true
	goal := report("objective")
	if goal.At == nil || *goal.At != 3 {
		t.Fatalf("Objective missing: %+v", goal)
	}
	*goal.At = 20
	if a.Front[3] != 3 {
		t.Fatal("Stage report aliased authoritative line")
	}
	a.Paused = true
	report("paused")
	a.Paused = false
	a.Front = []int{8}
	report("anchor")
	a.Front = []int{0}
	report("assembly")
	a.Manual = []string{"p0", "p1", "p2"}
	report("unavailable")
	a.Manual = nil
	a.Front = []int{0, 1}
	report("ready")
	s.advanceStage(a)
	if a.Mode != "attack" || s.ViewFor("blue").Armies[0].Progress != nil {
		t.Fatal("Advanced stage retained an obsolete report")
	}
}

func TestLiveFireOnlyForShooter(t *testing.T) {
	s := New(landField("plain", 18))
	s.Minute = 5
	s.battle([]int{-1, 0}, nil)
	blue := s.ViewFor("blue")
	found := false
	for _, e := range blue.Events {
		if e.From == nil {
			continue
		}
		found = true
		if *e.From != 18 || e.At == nil || *e.At != 19 {
			t.Fatalf("Invalid shot coordinates: %+v", e)
		}
		*e.From = 0
		*e.At = 1
	}
	if !found {
		t.Fatal("Missing private fire event")
	}
	for _, side := range []string{"red", ""} {
		for _, e := range s.ViewFor(side).Events {
			if e.From != nil {
				t.Fatalf("Side %q received a hidden shooter", side)
			}
		}
	}
	for _, e := range s.Events {
		if e.From != nil && (*e.From != 18 || *e.At != 19) {
			t.Fatal("Fire event aliases live positions")
		}
	}
	s.Units[1].At = 17
	for _, e := range s.Events {
		if e.From != nil && *e.From != 18 {
			t.Fatal("Firing position moved after the shot")
		}
	}
}

func TestRestoredTransientAndPrivateState(t *testing.T) {
	s := New(testBoard())
	from, at := 1, 2
	s.Events = []Event{{Audience: "blue", Text: "开火", From: &from, At: &at}}
	if err := ValidateState(s); err != nil {
		t.Fatal(err)
	}
	for _, e := range []Event{
		{Text: "开火", From: &from, At: &at},
		{Audience: "blue", Text: "开火", From: &from},
		{Audience: "blue", Text: "开火", From: &from, At: &from},
	} {
		s.Events = []Event{e}
		if ValidateState(s) == nil {
			t.Fatalf("Invalid private fire event accepted: %+v", e)
		}
	}
	s = New(commandField())
	sendArmyOrder(t, s, "blue", ArmyOrder{ArmyID: 1, Action: "form", UnitIDs: []string{"b"}})
	if err := ValidateState(s); err != nil {
		t.Fatal(err)
	}
	s.Armies[0].Progress = &StageProgress{Reason: "ready"}
	if ValidateState(s) == nil {
		t.Fatal("Saved state accepted derived stage progress")
	}
}
