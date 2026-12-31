package engine

import (
	"os"
	"testing"
)

func TestNationalCampaign(t *testing.T) {
	if os.Getenv("WARGAME_AI_EAST") != "1" {
		t.Skip("Requires eastern campaign and Node")
	}
	m := assaultEastMap(t)
	if err := Validate(m); err != nil {
		t.Fatal(err)
	}
	for _, nation := range []string{"germany", "austria"} {
		s := New(m)
		for range 2 {
			s.PlanNation(nation)
		}
		officers, training, moving := 0, 0, 0
		for _, u := range s.Units {
			if u.Nation != nation && (u.General != 0 || len(u.Path) > 0 || u.Stance != "") {
				t.Fatalf("Foreign order: %s", u.ID)
			}
			if u.General != 0 {
				officers++
			}
			if len(u.Path) > 0 {
				moving++
			}
		}
		for _, q := range s.Musters {
			if q.Nation != nation {
				t.Fatal("Foreign recruitment")
			}
			training++
		}
		if officers != 1 || training != 1 || moving == 0 {
			t.Fatalf("%s officers=%d training=%d moving=%d", nation, officers, training, moving)
		}
	}
	s := New(m)
	for i := 0; i < 360 && s.Winner == ""; i++ {
		if i%10 == 0 {
			for _, n := range []string{"germany", "austria", "russia"} {
				s.PlanNation(n)
			}
		}
		s.Step("")
		if i%30 == 0 || s.Winner != "" {
			if err := ValidateState(s); err != nil {
				t.Fatalf("Minute %d: %v", s.Minute, err)
			}
		}
	}
	t.Logf("Minute %d losses %+v", s.Minute, s.NationLosses)
}
