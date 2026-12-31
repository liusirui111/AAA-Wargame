package engine

import (
	"encoding/json"
	"math"
	"reflect"
	"strings"
	"testing"
)

func checkCasualties(t *testing.T, s *State, blueHP, blueUnits, redHP, redUnits int) {
	t.Helper()
	b, r := s.Casualties.Blue, s.Casualties.Red
	if b.HP != blueHP || b.Units != blueUnits || r.HP != redHP || r.Units != redUnits {
		t.Fatalf("Unexpected casualties at minute %d: %+v", s.Minute, s.Casualties)
	}
}

func TestCasualtiesProjection(t *testing.T) {
	m := landField("plain", 18)
	m.Units[1].Kind = "cavalry"
	s := New(m)
	if !strings.Contains(intelJSON(t, s.ViewFor("blue")), `"casualties":{"blue":{"hp":0,"units":0}}`) {
		t.Fatal("Friendly zero counters missing or enemy counter exposed")
	}
	advance(t, s, 5)
	checkCasualties(t, s, 12, 0, 10, 0)
	blue, red := s.ViewFor("blue"), s.ViewFor("red")
	checkCasualties(t, blue, 12, 0, 0, 0)
	checkCasualties(t, red, 0, 0, 10, 0)
	if !strings.Contains(intelJSON(t, red), `"casualties":{"red":{"hp":10,"units":0}}`) ||
		strings.Contains(intelJSON(t, s.ViewFor("viewer")), `"casualties"`) {
		t.Fatal("Invalid casualty visibility during play")
	}
	for _, side := range []string{"blue", "red", "viewer"} {
		original := intelJSON(t, s.ViewFor(side))
		var view State
		if err := json.Unmarshal([]byte(original), &view); err != nil || intelJSON(t, &view) != original {
			t.Fatalf("Snapshot changed after decoding for %s: %v", side, err)
		}
	}
	clone := *s
	clone.Casualties.Blue.Units++
	blue.Casualties.Blue.HP++
	red.Casualties.Red.HP++
	checkCasualties(t, s, 12, 0, 10, 0)
	before := intelJSON(t, s.ViewFor("blue"))
	clone = *s
	clone.Casualties.Red.HP += 70
	clone.Casualties.Red.Units++
	if intelJSON(t, clone.ViewFor("blue")) != before {
		t.Fatal("Hidden enemy casualties changed a friendly snapshot")
	}
}

func TestCasualtiesTerminalAndOverkill(t *testing.T) {
	for _, hp := range []int{1, 100} {
		s := New(landField("plain", 18))
		s.Units[0].HP, s.Units[1].HP = 1, hp
		advance(t, s, 5)
		if hp == 1 {
			if s.Winner != "draw" {
				t.Fatal("Expected simultaneous destruction")
			}
			checkCasualties(t, s, 1, 1, 1, 1)
		} else {
			if s.Winner != "blue" {
				t.Fatal("Expected elimination")
			}
			checkCasualties(t, s, 1, 0, 1, 1)
		}
		final := s.Casualties
		s.Step("")
		for _, side := range []string{"blue", "red", "viewer"} {
			view := s.ViewFor(side)
			if view.Casualties != final {
				t.Fatalf("Terminal totals changed for %s", side)
			}
			view.Casualties.Red.Units++
		}
		if s.Casualties != final {
			t.Fatal("Terminal counters mutated")
		}
	}
}

func TestCasualtiesRoutAndAttrition(t *testing.T) {
	s := New(landField("plain", 10, 11, 18, 20, 26, 27))
	advance(t, s, 5)
	if !s.Units[0].Routed || s.Casualties.Red.HP != 50 || s.Casualties.Red.Units != 0 {
		t.Fatal("Rout counted as destruction or uncapped damage")
	}
	s = New(landField("plain", 18))
	s.Units[0].HP, s.Units[0].Disruption = 4, 100
	s.startRegroup()
	s.routeBrokenUnits()
	advance(t, s, 5)
	checkCasualties(t, s, 0, 0, 3, 0)
	advance(t, s, 5)
	checkCasualties(t, s, 0, 0, 4, 1)

	s = New(testBoard())
	s.Units[0].HP, s.Units[0].Disruption = 2, 100
	s.startRegroup()
	s.routeBrokenUnits()
	advance(t, s, 5)
	checkCasualties(t, s, 1, 0, 0, 0)
	advance(t, s, 5)
	checkCasualties(t, s, 2, 1, 0, 0)
}

func TestCasualtiesBarrageAndReinforcement(t *testing.T) {
	m := suppliedField()
	m.Units[0].Kind, m.Units[1].At = "artillery", 3
	m.Units = append(m.Units, Unit{ID: "watch", Name: "观察哨", Side: "blue", Kind: "cavalry", At: 2, HP: 100, Morale: 100, Supply: 100})
	s := New(m)
	advance(t, s, 2)
	activate(t, s, "barrage", 3)
	advance(t, s, 8)
	checkCasualties(t, s, 19, 0, 19, 0)

	// 城镇守军脱战后可以补员。再次受伤时只累加本次损失。
	m = fundsField()
	m.Units[1].At = 1
	s = New(m)
	advance(t, s, 5)
	checkCasualties(t, s, 8, 0, 12, 0)
	s.Units[1].At = 47
	advance(t, s, 1)
	if err := s.Reinforce("blue", "b", 8); err != nil {
		t.Fatal(err)
	}
	checkCasualties(t, s, 8, 0, 12, 0)
	s.Units[1].At = 1
	advance(t, s, 4)
	if s.Casualties.Blue.HP != 8+100-s.Units[0].HP || s.Casualties.Blue.HP <= 8 {
		t.Fatal("Reinforcement erased prior losses")
	}
}

func TestCasualtiesLegacyAndRestore(t *testing.T) {
	s := New(landField("plain", 18))
	advance(t, s, 5)
	var wire map[string]json.RawMessage
	if err := json.Unmarshal([]byte(intelJSON(t, s)), &wire); err != nil {
		t.Fatal(err)
	}
	delete(wire, "casualties")
	old, err := json.Marshal(wire)
	if err != nil {
		t.Fatal(err)
	}
	var restored State
	if err := json.Unmarshal(old, &restored); err != nil {
		t.Fatal(err)
	}
	checkCasualties(t, &restored, 0, 0, 0, 0)
	if restored.CasualtiesSince != 5 || restored.ViewFor("red").CasualtiesSince != 5 || restored.ViewFor("").CasualtiesSince != 0 {
		t.Fatal("Wrong start minute for a legacy save")
	}
	advance(t, &restored, 5)
	checkCasualties(t, &restored, 5, 0, 5, 0)
	var again State
	if err := json.Unmarshal([]byte(intelJSON(t, &restored)), &again); err != nil || !reflect.DeepEqual(restored, again) {
		t.Fatalf("Casualty accounting changed on a second restore: %v", err)
	}
	advance(t, &restored, 5)
	advance(t, &again, 5)
	if again.CasualtiesSince != 5 || again.Casualties != restored.Casualties {
		t.Fatal("Restored totals diverged")
	}
}

func TestCasualtiesRejectInvalidSave(t *testing.T) {
	s := New(testBoard())
	advance(t, s, 1)
	for _, mutate := range []func(*State){
		func(v *State) { v.CasualtiesSince = -1 },
		func(v *State) { v.CasualtiesSince = 2 },
		func(v *State) { v.Casualties.Red.Units = -1 },
		func(v *State) { v.Casualties.Blue.HP = -1 },
		func(v *State) { v.Casualties.Blue.Units = 1 },
		func(v *State) { v.Casualties.Red.HP = math.MaxInt },
		func(v *State) { v.Casualties.Red = CasualtyCount{} },
	} {
		copy := *s
		mutate(&copy)
		if ValidateState(&copy) == nil {
			t.Fatal("Invalid casualty state accepted")
		}
	}
	for _, data := range []string{
		`{"casualties":{"blue":{"hp":1}}}`,
		`{"casualties":{"guest":{"hp":0,"units":0}}}`,
		`{"casualtiesSince":1}`,
	} {
		var invalid State
		if json.Unmarshal([]byte(data), &invalid) == nil {
			t.Fatalf("Invalid casualty fields accepted: %s", data)
		}
	}
}
