package engine

import (
	"encoding/json"
	"math"
	"reflect"
	"strings"
	"testing"
)

func attritionField(hp int) *State {
	s := New(testBoard())
	s.Units[0].HP, s.Units[0].Disruption = hp, 100
	s.startRegroup()
	s.routeBrokenUnits()
	return s
}

func TestAttritionFiveMinuteAndDestruction(t *testing.T) {
	s := attritionField(2)
	events := len(s.Events)
	advance(t, s, 4)
	if s.AttritionLosses != newAttritionLosses() || s.Units[0].HP != 2 {
		t.Fatal("Early attrition")
	}
	advance(t, s, 1)
	if s.AttritionLosses.Blue.HP != 1 || s.AttritionLosses.Blue.Units != 0 || s.Units[0].HP != 1 || len(s.Events) != events {
		t.Fatal("Missing attrition or extra event")
	}
	advance(t, s, 5)
	if s.Winner != "red" || s.AttritionLosses.Blue.HP != 2 || s.AttritionLosses.Blue.Units != 1 || s.Casualties != s.AttritionLosses || s.KindLosses.Blue[0] != s.AttritionLosses.Blue || s.SectorLosses.Blue[0] != s.AttritionLosses.Blue {
		t.Fatal("Incorrect accounting on elimination")
	}
	if err := ValidateState(s); err != nil {
		t.Fatal(err)
	}
	final := s.AttritionLosses
	s.Step("")
	if s.AttritionLosses != final {
		t.Fatal("Post-game attrition changed")
	}
}

func TestAttritionExcludesFireAndArrivals(t *testing.T) {
	s := New(landField("plain", 18))
	s.Units[0].HP, s.Units[0].Disruption = 2, 100
	s.startRegroup()
	s.routeBrokenUnits()
	advance(t, s, 5)
	if s.Casualties.Red.Units != 1 || s.AttritionLosses != newAttritionLosses() {
		t.Fatal("Incoming fire counted as attrition")
	}
	m := testBoard()
	m.Cells[1] = routTown("blue")
	s = New(m)
	s.Units[0].Disruption = 100
	s.startRegroup()
	s.routeBrokenUnits()
	s.Units[0].Progress = 19.0 / 24
	advance(t, s, 5)
	if s.Units[0].At != 1 || s.Units[0].RegroupUntil != 35 || s.Units[0].HP != 100 || s.AttritionLosses != newAttritionLosses() {
		t.Fatal("Arrival counted as attrition")
	}
	advance(t, s, 30)
	if s.Units[0].RegroupUntil != 0 || s.AttritionLosses != newAttritionLosses() {
		t.Fatal("Regrouping counted as attrition")
	}
}

func TestAttritionFogAndWire(t *testing.T) {
	s := attritionField(2)
	advance(t, s, 5)
	for _, side := range []string{"blue", "red", "viewer"} {
		view := s.ViewFor(side)
		raw := intelJSON(t, view)
		var wire struct{ AttritionLosses map[string]CasualtyCount }
		if err := json.Unmarshal([]byte(raw), &wire); err != nil {
			t.Fatal(err)
		}
		if side == "viewer" {
			if strings.Contains(raw, "attritionLosses") {
				t.Fatal("Observer learned attrition")
			}
		} else {
			v, ok := wire.AttritionLosses[side]
			if !ok || len(wire.AttritionLosses) != 1 || v.HP != s.AttritionLosses.forSide(side).HP {
				t.Fatal("Wrong side or zero count omitted")
			}
			copy := *s
			if side == "blue" {
				copy.AttritionLosses.Red.HP++
			} else {
				copy.AttritionLosses.Blue.HP++
			}
			view.AttritionLosses.forSide(side).HP++
			if raw != intelJSON(t, copy.ViewFor(side)) || raw != intelJSON(t, s.ViewFor(side)) {
				t.Fatal("Projection leaked or modified another record")
			}
		}
		var restored State
		if err := json.Unmarshal([]byte(raw), &restored); err != nil || intelJSON(t, &restored) != raw {
			t.Fatalf("Projection round trip failed: %v", err)
		}
	}
	advance(t, s, 5)
	for _, side := range []string{"blue", "red", "viewer"} {
		if s.ViewFor(side).AttritionLosses != s.AttritionLosses {
			t.Fatal("Incomplete terminal view")
		}
	}
}

func TestAttritionLegacyRestore(t *testing.T) {
	s := attritionField(4)
	advance(t, s, 7)
	for _, side := range []string{"", "blue", "red"} {
		source := s
		if side != "" {
			source = s.ViewFor(side)
		}
		var wire map[string]json.RawMessage
		if err := json.Unmarshal([]byte(intelJSON(t, source)), &wire); err != nil {
			t.Fatal(err)
		}
		delete(wire, "attritionLosses")
		data, err := json.Marshal(wire)
		if err != nil {
			t.Fatal(err)
		}
		var loaded State
		if err = json.Unmarshal(data, &loaded); err != nil {
			t.Fatal(err)
		}
		if side != "" {
			if loaded.AttritionLosses != (Casualties{}) || strings.Contains(intelJSON(t, &loaded), "attritionLosses") {
				t.Fatal("Invented data for old player view")
			}
			continue
		}
		if err = ValidateState(&loaded); err != nil {
			t.Fatal(err)
		}
		if loaded.AttritionLossesSince != 7 || loaded.AttritionLosses != newAttritionLosses() || loaded.Casualties.Blue.HP != 1 || loaded.ViewFor("blue").AttritionLossesSince != 7 || loaded.ViewFor("viewer").AttritionLossesSince != 0 {
			t.Fatal("Wrong legacy start")
		}
		advance(t, &loaded, 3)
		if loaded.AttritionLosses.Blue.HP != 1 || loaded.Casualties.Blue.HP != 2 {
			t.Fatal("Missing first volley after restore")
		}
		var again State
		if err = json.Unmarshal([]byte(intelJSON(t, &loaded)), &again); err != nil || !reflect.DeepEqual(loaded, again) {
			t.Fatalf("Round trip changed save: %v", err)
		}
		advance(t, &again, 10)
		if again.Casualties.Blue.HP != 4 || again.AttritionLosses.Blue.HP != 3 || again.AttritionLosses.Blue.Units != 1 || again.AttritionLossesSince != 7 {
			t.Fatal("Historical losses were backfilled or reset")
		}
		if err = ValidateState(&again); err != nil {
			t.Fatal(err)
		}
	}
}

func TestAttritionInvalid(t *testing.T) {
	s := attritionField(2)
	advance(t, s, 10)
	for i, change := range []func(*State){
		func(v *State) { v.AttritionLossesSince = -1 },
		func(v *State) { v.AttritionLossesSince = 11 },
		func(v *State) { v.AttritionLossesSince = 10 },
		func(v *State) { v.AttritionLosses.Red = CasualtyCount{} },
		func(v *State) { v.AttritionLosses.Blue.HP = -1 },
		func(v *State) { v.AttritionLosses.Blue.HP = math.MaxInt },
		func(v *State) { v.AttritionLosses.Blue.Units = -1 },
		func(v *State) { v.AttritionLosses.Blue.Units = 2 },
		func(v *State) { v.AttritionLosses.Blue.Units = 0 },
		func(v *State) { v.AttritionLosses.Red.HP = 1 },
		func(v *State) {
			v.AttritionLosses.Blue.HP = 65
			v.AttritionLossesSince = 5
			v.Casualties.Blue.HP = 65
			v.SectorLosses.Blue[0].HP = 65
			v.KindLosses.Blue[0].HP = 65
		},
	} {
		copy := *s
		change(&copy)
		if ValidateState(&copy) == nil {
			t.Fatalf("Accepted invalid attrition: %d", i)
		}
	}
	for _, raw := range []string{
		"{\"attritionLossesSince\":1}", "{\"attritionLosses\":null}", "{\"attritionLosses\":{}}",
		"{\"attritionLosses\":{\"blue\":{\"hp\":0,\"units\":0}}}",
		"{\"attritionLosses\":{\"blue\":{\"hp\":0},\"red\":{\"hp\":0,\"units\":0}}}",
		"{\"attritionLosses\":{\"blue\":{\"hp\":0,\"units\":0},\"red\":{\"hp\":0,\"units\":null}}}",
		"{\"attritionLosses\":{\"blue\":{\"hp\":0,\"units\":0},\"guest\":{\"hp\":0,\"units\":0}}}",
		"{\"attritionLosses\":{\"blue\":{\"hp\":0,\"units\":0},\"red\":{\"hp\":0,\"units\":0}},\"attritionLossesSince\":null}",
	} {
		var v State
		if json.Unmarshal([]byte(raw), &v) == nil {
			t.Fatalf("Accepted malformed input: %s", raw)
		}
	}
}

func TestAttritionLegacyWithoutAnyTotals(t *testing.T) {
	s := attritionField(4)
	advance(t, s, 7)
	var wire map[string]json.RawMessage
	if err := json.Unmarshal([]byte(intelJSON(t, s)), &wire); err != nil {
		t.Fatal(err)
	}
	for _, key := range []string{"casualties", "kindLosses", "sectorLosses", "attritionLosses"} {
		delete(wire, key)
	}
	raw, err := json.Marshal(wire)
	if err != nil {
		t.Fatal(err)
	}
	var loaded State
	if err = json.Unmarshal(raw, &loaded); err != nil {
		t.Fatal(err)
	}
	if err = ValidateState(&loaded); err != nil {
		t.Fatal(err)
	}
	if loaded.AttritionLossesSince != 7 || loaded.CasualtiesSince != 7 || loaded.KindLossesSince != 7 || loaded.SectorLossesSince != 7 || loaded.AttritionLosses != newAttritionLosses() {
		t.Fatal("Wrong origin for an old save without accounting")
	}
	advance(t, &loaded, 3)
	if err = ValidateState(&loaded); err != nil {
		t.Fatal(err)
	}
	if loaded.AttritionLosses != loaded.Casualties || loaded.AttritionLosses.Blue.HP != 1 {
		t.Fatal("Historical losses were backfilled")
	}
}

func TestAttritionDifferentStarts(t *testing.T) {
	s := attritionField(4)
	advance(t, s, 10)
	// 总账与战区从开局统计，兵种从第五分钟后统计，掉队从第七分钟后统计。
	s.KindLossesSince, s.KindLosses.Blue[0].HP = 5, 1
	s.AttritionLossesSince, s.AttritionLosses.Blue.HP = 7, 1
	var restored State
	if err := json.Unmarshal([]byte(intelJSON(t, s)), &restored); err != nil {
		t.Fatal(err)
	}
	if err := ValidateState(&restored); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(*s, restored) {
		t.Fatal("Changed accounting intervals")
	}
	restored.AttritionLosses.Blue.HP++
	if err := ValidateState(&restored); err == nil {
		t.Fatal("Attrition exceeded the earlier kind ledger")
	}
	restored.AttritionLossesSince = 0
	if err := ValidateState(&restored); err != nil {
		t.Fatal(err)
	}
}
