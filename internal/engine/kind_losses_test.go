package engine

import (
	"encoding/json"
	"math"
	"reflect"
	"testing"
)

func TestKindLossProjection(t *testing.T) {
	s := New(landField("plain", 18))
	for _, elapsed := range []int{0, 5} {
		advance(t, s, elapsed)
		for _, side := range []string{"blue", "red", "viewer"} {
			view := s.ViewFor(side)
			wire := intelJSON(t, view)
			var v struct{ KindLosses map[string][]CasualtyCount }
			if err := json.Unmarshal([]byte(wire), &v); err != nil {
				t.Fatal(err)
			}
			if side == "viewer" {
				if v.KindLosses != nil {
					t.Fatal("Spectator received kind losses")
				}
				continue
			}
			if len(v.KindLosses) != 1 || len(v.KindLosses[side]) != 3 || *view.KindLosses.forSide(side) != *s.KindLosses.forSide(side) {
				t.Fatalf("Unexpected projection for %s: %+v", side, v)
			}
			var decoded State
			if err := json.Unmarshal([]byte(wire), &decoded); err != nil || intelJSON(t, &decoded) != wire {
				t.Fatalf("Changed projection for %s: %v", side, err)
			}
			copy := *s
			if side == "blue" {
				copy.KindLosses.Red[0].HP++
			} else {
				copy.KindLosses.Blue[0].HP++
			}
			view.KindLosses.forSide(side)[1].Units++
			if wire != intelJSON(t, copy.ViewFor(side)) || wire != intelJSON(t, s.ViewFor(side)) {
				t.Fatal("Hidden counter leaked or view aliased authoritative data")
			}
		}
	}
}

func TestKindLossOverkillAndRout(t *testing.T) {
	s := New(landField("plain", 18))
	s.Units[0].HP, s.Units[1].HP = 1, 1
	advance(t, s, 5)
	want := newSectorLosses()
	want.Blue[0].HP, want.Blue[0].Units = 1, 1
	want.Red[0].HP, want.Red[0].Units = 1, 1
	if s.Winner != "draw" || s.KindLosses != want {
		t.Fatalf("Unexpected overkill: %+v", s.KindLosses)
	}
	for _, side := range []string{"blue", "red", "viewer"} {
		view := s.ViewFor(side)
		if view.KindLosses != want {
			t.Fatalf("Incomplete terminal losses for %s", side)
		}
		view.KindLosses.Blue[0].Units++
	}
	s.Step("")
	if s.KindLosses != want {
		t.Fatal("Final losses changed")
	}
	s = New(landField("plain", 10, 11, 18, 20, 26, 27))
	advance(t, s, 5)
	if !s.Units[0].Routed || s.KindLosses.Red[0].HP != 50 || s.KindLosses.Red[0].Units != 0 {
		t.Fatal("Rout counted as destruction")
	}
	s = New(testBoard())
	s.Units[0].HP, s.Units[0].Disruption = 2, 100
	s.startRegroup()
	s.routeBrokenUnits()
	advance(t, s, 10)
	if s.KindLosses.Blue[0].HP != 2 || s.KindLosses.Blue[0].Units != 1 {
		t.Fatal("Missing attrition")
	}
}

func TestKindLossFriendlyFireAndReinforce(t *testing.T) {
	m := suppliedField()
	m.Units[0].Kind, m.Units[1].At = "artillery", 3
	m.Units = append(m.Units, Unit{ID: "watch", Name: "观察哨", Side: "blue", Kind: "cavalry", At: 2, HP: 100, Morale: 100, Supply: 100})
	s := New(m)
	advance(t, s, 2)
	activate(t, s, "barrage", 3)
	advance(t, s, 8)
	want := newSectorLosses()
	want.Blue[1].HP, want.Red[0].HP = 19, 19
	if s.KindLosses != want {
		t.Fatalf("Friendly fire mismatch: %+v", s.KindLosses)
	}
	m = fundsField()
	m.Units[1].At = 1
	s = New(m)
	advance(t, s, 5)
	before := s.KindLosses
	s.Units[1].At = 47
	advance(t, s, 1)
	if err := s.Reinforce("blue", "b", 8); err != nil {
		t.Fatal(err)
	}
	if before.Blue[0].HP != 8 || s.KindLosses != before {
		t.Fatal("Reinforcement changed prior losses")
	}
}

func TestKindLossLegacyAndRestore(t *testing.T) {
	s := New(landField("plain", 18))
	advance(t, s, 5)
	var wire map[string]json.RawMessage
	if err := json.Unmarshal([]byte(intelJSON(t, s)), &wire); err != nil {
		t.Fatal(err)
	}
	delete(wire, "kindLosses")
	for _, hasTotal := range []bool{true, false} {
		if !hasTotal {
			delete(wire, "casualties")
		}
		data, err := json.Marshal(wire)
		if err != nil {
			t.Fatal(err)
		}
		var restored State
		if err = json.Unmarshal(data, &restored); err != nil {
			t.Fatal(err)
		}
		if err = ValidateState(&restored); err != nil {
			t.Fatal(err)
		}
		if restored.KindLosses != newSectorLosses() || restored.KindLossesSince != 5 || restored.ViewFor("blue").KindLossesSince != 5 || restored.ViewFor("viewer").KindLossesSince != 0 {
			t.Fatal("Unexpected legacy kind history")
		}
		advance(t, &restored, 5)
		want := newSectorLosses()
		want.Blue[0].HP, want.Red[0].HP = 5, 5
		hp := 5
		if hasTotal {
			hp += 12
		}
		checkCasualties(t, &restored, hp, 0, hp, 0)
		if restored.KindLosses != want {
			t.Fatalf("Wrong incremental kind losses: %+v", restored.KindLosses)
		}
		var again State
		if err = json.Unmarshal([]byte(intelJSON(t, &restored)), &again); err != nil || !reflect.DeepEqual(restored, again) {
			t.Fatalf("Sector restore changed state: %v", err)
		}
		advance(t, &again, 5)
		advance(t, &restored, 5)
		if again.KindLosses != restored.KindLosses || again.KindLossesSince != 5 {
			t.Fatal("Restored losses diverged")
		}
	}
}

func TestKindLossRejectInvalid(t *testing.T) {
	s := New(landField("plain", 18))
	advance(t, s, 5)
	for i, change := range []func(*State){
		func(v *State) { v.KindLossesSince = -1 },
		func(v *State) { v.KindLossesSince = 6 },
		func(v *State) { v.KindLossesSince = 5 },
		func(v *State) { v.CasualtiesSince = 1 },
		func(v *State) { v.KindLosses.Red[0].HP = math.MaxInt },
		func(v *State) { v.KindLosses.Blue[2].HP = -1 },
		func(v *State) { v.KindLosses.Red[0].Units = -1 },
		func(v *State) { v.KindLosses.Red[0].HP-- },
		func(v *State) { v.KindLosses.Blue[0].HP++ },
		func(v *State) { v.KindLosses.Blue[2].Units = 1; v.Casualties.Blue.Units = 1 },
		func(v *State) { v.KindLosses.Red = [3]CasualtyCount{} },
	} {
		v := *s
		change(&v)
		if ValidateState(&v) == nil {
			t.Fatalf("Accepted invalid kind state %d", i)
		}
	}
	const c = `{"hp":0,"units":0}`
	for _, data := range []string{
		`{"kindLossesSince":1}`,
		`{"kindLosses":{}}`, `{"kindLosses":null}`, `{"kindLossesSince":null}`, `{"kindLosses":{"blue":[` + c + "," + c + "," + c + `]}}`,
		`{"kindLosses":{"blue":[` + c + "," + c + `]}}`,
		`{"kindLosses":{"red":[` + c + "," + c + "," + c + "," + c + `]}}`,
		`{"kindLosses":{"guest":[` + c + "," + c + "," + c + `]}}`,
		`{"kindLosses":{"blue":[` + c + "," + c + `,{"hp":0}]}}`,
	} {
		var v State
		if json.Unmarshal([]byte(data), &v) == nil {
			t.Fatalf("Accepted malformed kind losses: %s", data)
		}
	}
}
func TestKindLossArtilleryRegroup(t *testing.T) {
	m := fundsField()
	m.Units[0].Kind = "artillery"
	m.Units[1].At = 1
	s := New(m)
	advance(t, s, 5)
	before := s.KindLosses
	if before.Blue[2].HP == 0 || before.Blue[2] != s.Casualties.Blue {
		t.Fatal("Missing artillery losses")
	}
	s.Units[1].At = 47
	s.Units[0].Disruption = 100
	s.startRegroup()
	s.routeBrokenUnits()
	if s.Units[0].RegroupUntil != 35 {
		t.Fatal("Regroup did not start")
	}
	advance(t, s, 30)
	if s.Units[0].RegroupUntil != 0 || s.KindLosses != before {
		t.Fatal("Regroup changed losses")
	}
}
func TestKindLossMissingProjection(t *testing.T) {
	s := New(testBoard()).ViewFor("blue")
	s.KindLosses = KindLosses{}
	var v State
	if err := json.Unmarshal([]byte(intelJSON(t, s)), &v); err != nil || v.KindLosses != (KindLosses{}) {
		t.Fatalf("Invented kind losses: %v", err)
	}
}

func TestKindLossIntervalRestore(t *testing.T) {
	for _, tc := range []struct {
		name           string
		gap, hp, units int
		valid          bool
	}{
		{"same totals different breakdown", 0, 0, 0, true},
		{"same time different hp", 0, 1, 0, false},
		{"same time different units", 0, 0, 1, false},
		{"late hp greater", 1, -1, 0, false},
		{"late units greater", 1, 1, -1, false},
		{"insufficient hp", 1, 1, 2, false},
		{"one minute hp limit", 1, 6400, 64, true},
		{"one minute excessive hp", 1, 6401, 64, false},
		{"one minute excessive units", 1, 100, 65, false},
		{"two minutes", 2, 6401, 65, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			for _, side := range []string{"blue", "red"} {
				for _, kindFirst := range []bool{true, false} {
					s := New(testBoard())
					s.Minute = 20
					s.CasualtiesSince = 5
					s.KindLossesSince, s.SectorLossesSince = 10, 10+tc.gap
					first, last := s.KindLosses.forSide(side), s.SectorLosses.forSide(side)
					if !kindFirst {
						s.KindLossesSince, s.SectorLossesSince = s.SectorLossesSince, s.KindLossesSince
						first, last = last, first
					}
					total := s.Casualties.forSide(side)
					total.HP, total.Units = 8000, 100
					first[2].HP, first[2].Units = 10+tc.hp, 2+tc.units
					last[0].HP, last[0].Units = 10, 2
					var restored State
					if err := json.Unmarshal([]byte(intelJSON(t, s)), &restored); err != nil {
						t.Fatal(err)
					}
					err := ValidateState(&restored)
					if tc.valid && err != nil || !tc.valid && (err == nil || err.Error() != "Inconsistent loss interval") {
						t.Fatalf("Unexpected interval result: side=%s kindFirst=%t err=%v", side, kindFirst, err)
					}
				}
			}
		})
	}
}
