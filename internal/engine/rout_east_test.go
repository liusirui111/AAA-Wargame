package engine

import (
	"encoding/json"
	"os"
	"os/exec"
	"testing"
)

// 直接读取东线实图。静止方不下令，仍会自动接敌、溃退和重整。
func TestRoutEastOutcomes(t *testing.T) {
	if os.Getenv("WARGAME_AI_EAST") != "1" {
		t.Skip("Requires WARGAME_AI_EAST=1 and Node 24")
	}
	cmd := exec.Command("node", "--experimental-strip-types", "--input-type=module", "-e",
		"import {easternFront} from './east.ts'; process.stdout.write(JSON.stringify(easternFront))")
	cmd.Dir = "../../web/src"
	data, err := cmd.Output()
	if err != nil {
		t.Fatal(err)
	}
	var m Scenario
	if err := json.Unmarshal(data, &m); err != nil {
		t.Fatal(err)
	}
	if err := Validate(m); err != nil {
		t.Fatal(err)
	}
	for _, side := range []string{"blue", "red"} {
		t.Run(side, func(t *testing.T) {
			s := New(m)
			broken := make(map[string]int)
			regrouped := make(map[string]bool)
			moved := make(map[string]bool)
			low := 0
			for s.Winner == "" && s.Minute < 2400 {
				s.Step(side)
				for _, u := range s.Units {
					start, seen := broken[u.ID]
					if u.Routed && !seen {
						broken[u.ID] = u.At
						if u.HP <= 10 {
							low++
						}
					}
					if seen && u.At != start {
						moved[u.ID] = true
					}
					if seen && u.RegroupUntil != 0 {
						regrouped[u.ID] = true
					}
				}
			}
			if err := ValidateState(s); err != nil {
				t.Fatal(err)
			}
			score := s.score()
			reason := "points"
			switch {
			case s.elimination() != "":
				reason = "elimination"
			case score.overrun(opposingSide(side)):
				reason = "headquarters"
			case s.VictoryPoints(side) < m.VictoryTarget:
				t.Fatal("No decisive outcome")
			}
			t.Logf("winner=%s minute=%d blue=%d red=%d target=%d cause=%s routed=%d reachedTown=%d", s.Winner,
				s.Minute, score.blue, score.red, m.VictoryTarget, reason, len(broken), len(regrouped))
			t.Logf("First withdrawal with at most ten HP=%d, cleared first hex=%d", low, len(moved))
			if s.Winner != side {
				t.Fatalf("Expected victory for %s", side)
			}
		})
	}
}
