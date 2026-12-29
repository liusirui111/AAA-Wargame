package engine

import (
	"encoding/json"
	"math"
	"reflect"
	"testing"
)

func TestSectorLossGeography(t *testing.T) {
	// 前端按格子起点向下取整，不整除时分别核实两处分界。
	s := &State{Scenario: Scenario{Width: 8, Height: 7}}
	columns := [8]int{0, 0, 0, 1, 1, 1, 2, 2}
	rows := [7]int{0, 0, 0, 1, 1, 2, 2}
	for _, theater := range []string{"", "west", "east"} {
		s.Theater = theater
		for y, row := range rows {
			for x, col := range columns {
				want := col
				if theater == "east" {
					want = row
				}
				if got := s.lossSector(y*s.Width + x); got != want {
					t.Fatalf("Wrong sector %q (%d,%d): got %d want %d", theater, x, y, got, want)
				}
			}
		}
	}
}

func TestSectorLossAtDamage(t *testing.T) {
	// 跨区抵达当分钟接敌，按新位置记账。第二轮换区交火，历史损失留在原区。
	m := suppliedField()
	m.Units[0].At, m.Units[1].At = 2, 4
	s := New(m)
	advance(t, s, 1)
	issue(t, s, 0, 3)
	advance(t, s, 23)
	if s.Units[0].At != 2 || s.SectorLosses != newSectorLosses() {
		t.Fatal("Loss before contact")
	}
	advance(t, s, 1)
	want := newSectorLosses()
	firstBlue, firstRed := s.Units[0].HP, s.Units[1].HP
	want.Blue[1].HP, want.Red[1].HP = 100-firstBlue, 100-firstRed
	if firstBlue >= 100 || firstRed >= 100 || s.Units[0].At != 3 || s.SectorLosses != want {
		t.Fatalf("Wrong arrival losses: %+v", s.SectorLosses)
	}
	s.Units[0].At, s.Units[1].At = 5, 6
	advance(t, s, 5)
	secondBlue, secondRed := s.Units[0].HP, s.Units[1].HP
	want.Blue[1].HP += firstBlue - secondBlue
	want.Red[2].HP = firstRed - secondRed
	if secondBlue >= firstBlue || secondRed >= firstRed || s.SectorLosses != want {
		t.Fatalf("Loss moved with the unit: %+v", s.SectorLosses)
	}
	checkCasualties(t, s, 100-secondBlue, 0, 100-secondRed, 0)
}

func TestSectorLossProjection(t *testing.T) {
	s := New(landField("plain", 18))
	for _, elapsed := range []int{0, 5} {
		advance(t, s, elapsed)
		for _, side := range []string{"blue", "red", "viewer"} {
			view := s.ViewFor(side)
			wire := intelJSON(t, view)
			var v struct{ SectorLosses map[string][]CasualtyCount }
			if err := json.Unmarshal([]byte(wire), &v); err != nil {
				t.Fatal(err)
			}
			if side == "viewer" {
				if v.SectorLosses != nil {
					t.Fatal("Spectator received sector losses")
				}
				continue
			}
			if len(v.SectorLosses) != 1 || len(v.SectorLosses[side]) != 3 || *view.SectorLosses.forSide(side) != *s.SectorLosses.forSide(side) {
				t.Fatalf("Unexpected projection for %s: %+v", side, v)
			}
			var decoded State
			if err := json.Unmarshal([]byte(wire), &decoded); err != nil || intelJSON(t, &decoded) != wire {
				t.Fatalf("Changed projection for %s: %v", side, err)
			}
			copy := *s
			if side == "blue" {
				copy.SectorLosses.Red[1].HP++
			} else {
				copy.SectorLosses.Blue[0].HP++
			}
			view.SectorLosses.forSide(side)[1].Units++
			if wire != intelJSON(t, copy.ViewFor(side)) || wire != intelJSON(t, s.ViewFor(side)) {
				t.Fatal("Hidden counter leaked or view aliased authoritative data")
			}
		}
	}
}

func TestSectorLossOverkillAndRout(t *testing.T) {
	s := New(landField("plain", 18))
	s.Units[0].HP, s.Units[1].HP = 1, 1
	advance(t, s, 5)
	want := newSectorLosses()
	want.Blue[0].HP, want.Blue[0].Units = 1, 1
	want.Red[1].HP, want.Red[1].Units = 1, 1
	if s.Winner != "draw" || s.SectorLosses != want {
		t.Fatalf("Unexpected overkill: %+v", s.SectorLosses)
	}
	for _, side := range []string{"blue", "red", "viewer"} {
		view := s.ViewFor(side)
		if view.SectorLosses != want {
			t.Fatalf("Incomplete terminal losses for %s", side)
		}
		view.SectorLosses.Blue[0].Units++
	}
	s.Step("")
	if s.SectorLosses != want {
		t.Fatal("Final losses changed")
	}
	s = New(landField("plain", 10, 11, 18, 20, 26, 27))
	advance(t, s, 5)
	if !s.Units[0].Routed || s.SectorLosses.Red[1].HP != 50 || s.SectorLosses.Red[1].Units != 0 {
		t.Fatal("Rout counted as destruction")
	}
	s = New(testBoard())
	s.Units[0].HP, s.Units[0].Disruption = 2, 100
	s.startRegroup()
	s.routeBrokenUnits()
	advance(t, s, 10)
	if s.SectorLosses.Blue[0].HP != 2 || s.SectorLosses.Blue[0].Units != 1 {
		t.Fatal("Missing attrition")
	}
}

func TestSectorLossFriendlyFireAndReinforce(t *testing.T) {
	m := suppliedField()
	m.Units[0].Kind, m.Units[1].At = "artillery", 3
	m.Units = append(m.Units, Unit{ID: "watch", Name: "观察哨", Side: "blue", Kind: "cavalry", At: 2, HP: 100, Morale: 100, Supply: 100})
	s := New(m)
	advance(t, s, 2)
	activate(t, s, "barrage", 3)
	advance(t, s, 8)
	want := newSectorLosses()
	want.Blue[0].HP, want.Red[1].HP = 24, 29
	if s.SectorLosses != want {
		t.Fatalf("Friendly fire mismatch: %+v", s.SectorLosses)
	}
	m = fundsField()
	m.Units[1].At = 1
	s = New(m)
	advance(t, s, 5)
	before := s.SectorLosses
	s.Units[1].At = 47
	advance(t, s, 1)
	if err := s.Reinforce("blue", "b", 8); err != nil {
		t.Fatal(err)
	}
	if before.Blue[0].HP != 8 || s.SectorLosses != before {
		t.Fatal("Reinforcement changed prior losses")
	}
}

func TestSectorLossLegacyAndRestore(t *testing.T) {
	s := New(landField("plain", 18))
	advance(t, s, 5)
	var wire map[string]json.RawMessage
	if err := json.Unmarshal([]byte(intelJSON(t, s)), &wire); err != nil {
		t.Fatal(err)
	}
	delete(wire, "sectorLosses")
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
		if restored.SectorLosses != newSectorLosses() || restored.SectorLossesSince != 5 || restored.ViewFor("blue").SectorLossesSince != 5 || restored.ViewFor("viewer").SectorLossesSince != 0 {
			t.Fatal("Unexpected legacy sector history")
		}
		advance(t, &restored, 5)
		want := newSectorLosses()
		want.Blue[0].HP, want.Red[1].HP = 5, 5
		hp := 5
		if hasTotal {
			hp += 12
		}
		checkCasualties(t, &restored, hp, 0, hp, 0)
		if restored.SectorLosses != want {
			t.Fatalf("Wrong incremental sector losses: %+v", restored.SectorLosses)
		}
		var again State
		if err = json.Unmarshal([]byte(intelJSON(t, &restored)), &again); err != nil || !reflect.DeepEqual(restored, again) {
			t.Fatalf("Sector restore changed state: %v", err)
		}
		advance(t, &again, 5)
		advance(t, &restored, 5)
		if again.SectorLosses != restored.SectorLosses || again.SectorLossesSince != 5 {
			t.Fatal("Restored losses diverged")
		}
	}
}

func TestSectorLossRejectInvalid(t *testing.T) {
	s := New(landField("plain", 18))
	advance(t, s, 5)
	for i, change := range []func(*State){
		func(v *State) { v.SectorLossesSince = -1 },
		func(v *State) { v.SectorLossesSince = 6 },
		func(v *State) { v.SectorLossesSince = 5 },
		func(v *State) { v.CasualtiesSince = 1 },
		func(v *State) { v.SectorLosses.Red[0].HP = math.MaxInt },
		func(v *State) { v.SectorLosses.Blue[2].HP = -1 },
		func(v *State) { v.SectorLosses.Red[1].Units = -1 },
		func(v *State) { v.SectorLosses.Red[1].HP-- },
		func(v *State) { v.SectorLosses.Blue[0].HP++ },
		func(v *State) { v.SectorLosses.Blue[2].Units = 1; v.Casualties.Blue.Units = 1 },
		func(v *State) { v.SectorLosses.Red = [3]CasualtyCount{} },
	} {
		v := *s
		change(&v)
		if ValidateState(&v) == nil {
			t.Fatalf("Accepted invalid sector state %d", i)
		}
	}
	const c = `{"hp":0,"units":0}`
	for _, data := range []string{
		`{"sectorLossesSince":1}`,
		`{"sectorLosses":{}}`,
		`{"sectorLosses":{"blue":[` + c + "," + c + `]}}`,
		`{"sectorLosses":{"red":[` + c + "," + c + "," + c + "," + c + `]}}`,
		`{"sectorLosses":{"guest":[` + c + "," + c + "," + c + `]}}`,
		`{"sectorLosses":{"blue":[` + c + "," + c + `,{"hp":0}]}}`,
	} {
		var v State
		if json.Unmarshal([]byte(data), &v) == nil {
			t.Fatalf("Accepted malformed sector losses: %s", data)
		}
	}
}
