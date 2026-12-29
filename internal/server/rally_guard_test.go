package server

import (
	"testing"
	"wargame/internal/engine"
)

func TestRallyRecapture12(t *testing.T) {
	s := &engine.State{Scenario: engine.Scenario{Cells: make([]engine.Cell, 3)}}
	s.Cells[0] = engine.Cell{Terrain: "town", Objective: true, Owner: "red"}
	s.Cells[1].Terrain = "plain"
	r := &room{state: s}
	town, until, old, point, ready := 0, 60, -1, 1, 180
	req := command{Type: "tactic", Action: "set-rally", UnitID: "town", Target: &town, TrainingUntil: &until, RallyAt: &point, ExpectedReadyAt: &ready, ExpectedRallyAt: &old}
	if got := r.issue("blue", req); got != "Not your town" {
		t.Fatalf("Unexpected result: %s", got)
	}
	s.Cells[0].Owner = "blue"
	if got := r.issue("blue", req); got != "Training changed" {
		t.Fatalf("Unexpected result: %s", got)
	}
	// 原骑兵在第零分钟征募，新步兵在第十五分钟征募，完训分钟相同。
	s.Minute = 15
	s.Musters = []engine.Muster{{At: 0, Side: "blue", Until: 60, ReadyAt: 195}}
	if got := r.issue("blue", req); got != "Training changed" || s.Musters[0].RallyAt != nil {
		t.Fatalf("Stale order accepted: %s", got)
	}
	ready = 195
	if got := r.issue("blue", req); got != "" || s.Musters[0].RallyAt == nil {
		t.Fatalf("Current batch rejected: %s", got)
	}
}
