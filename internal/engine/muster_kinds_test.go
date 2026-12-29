package engine

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"
)

func TestMusterTownLevels(t *testing.T) {
	for _, tc := range []struct {
		vp          int
		hq          string
		level, want int
	}{
		{0, "", 0, 1}, {1, "", 0, 1}, {2, "", 0, 1}, {3, "", 0, 2}, {4, "", 0, 3}, {20, "", 0, 3},
		{0, "blue", 0, 3}, {3, "red", 0, 3}, {5, "blue", 1, 1}, {4, "", 2, 2}, {0, "", 3, 3},
	} {
		c := Cell{Terrain: "town", Objective: true, VP: tc.vp, HQ: tc.hq, TownLevel: tc.level}
		if got := c.recruitmentLevel(); got != tc.want {
			t.Fatalf("Level %d, expected %d for %+v", got, tc.want, c)
		}
	}
	for _, c := range []Cell{
		{Terrain: "town", Objective: true, TownLevel: -1},
		{Terrain: "town", Objective: true, TownLevel: 4},
		{Terrain: "town", TownLevel: 1},
		{Terrain: "plain", Objective: true, TownLevel: 2},
		{Terrain: "bridge", Objective: true, TownLevel: 3},
	} {
		m := musterBoard()
		m.Cells[1] = c
		if Validate(m) == nil || ValidateState(New(m)) == nil {
			t.Fatalf("Invalid town accepted: %+v", c)
		}
	}
	m := victoryField()
	m.Cells[1].Terrain, m.Cells[46].Terrain = "town", "town"
	m.Cells[27].TownLevel = 1
	s := victoryStart(t, m)
	if err := s.Tactic("blue", "town", "recruit-artillery", 27); err == nil || err.Error() != "Town level too low" {
		t.Fatalf("Explicit level did not override HQ: %v", err)
	}
	if err := s.Tactic("red", "town", "recruit-artillery", 28); err != nil {
		t.Fatal(err)
	}
	if err := s.Tactic("blue", "town", "recruit-cavalry", 46); err != nil {
		t.Fatal(err)
	}
	if err := ValidateState(s); err != nil {
		t.Fatal(err)
	}
}

func TestMusterKinds(t *testing.T) {
	for _, tc := range []struct {
		action, kind, wire, label string
		level, duration           int
	}{
		{"recruit", "infantry", "", "步兵", 1, 45},
		{"recruit-cavalry", "cavalry", "cavalry", "骑兵", 2, 60},
		{"recruit-artillery", "artillery", "artillery", "炮兵", 3, 90},
	} {
		t.Run(tc.kind, func(t *testing.T) {
			m := musterBoard()
			m.Cells[1].TownLevel = tc.level
			if err := Validate(m); err != nil {
				t.Fatal(err)
			}
			s := New(m)
			advance(t, s, 7)
			opponent := s.ViewFor("red")
			if err := s.Tactic("blue", "town", tc.action, 1); err != nil {
				t.Fatal(err)
			}
			want := Muster{Side: "blue", At: 1, Until: 7 + tc.duration, ReadyAt: 187, Kind: tc.wire}
			own := s.ViewFor("blue")
			if len(own.Musters) != 1 || own.Musters[0] != want || !reflect.DeepEqual(opponent, s.ViewFor("red")) {
				t.Fatal("Wrong private order or leaked training")
			}
			data, err := json.Marshal(want)
			if err != nil || strings.Contains(string(data), "\"kind\"") != (tc.wire != "") {
				t.Fatalf("Wrong recruitment encoding: %s", data)
			}
			advance(t, s, tc.duration-1)
			if len(s.Units) != 2 || s.Musters[0] != want {
				t.Fatal("Early reinforcement")
			}
			raw, err := json.Marshal(s)
			if err != nil {
				t.Fatal(err)
			}
			var saved State
			if err = json.Unmarshal(raw, &saved); err != nil {
				t.Fatal(err)
			}
			if err = ValidateState(&saved); err != nil {
				t.Fatal(err)
			}
			s = &saved
			advance(t, s, 1)
			if len(s.Units) != 3 || s.Musters[0].Until != 0 || s.Musters[0].Kind != tc.wire {
				t.Fatal("Wrong completion after reload")
			}
			u := s.Units[2]
			if u.Kind != tc.kind || u.AutoBarrage != (tc.kind == "artillery") || u.AutoAim || u.At != 1 || !strings.Contains(u.Name, tc.label) || u.HP != 70 || u.Supply != 80 || u.Morale != 75 {
				t.Fatalf("Wrong reinforcement: %+v", u)
			}
			advance(t, s, 179-tc.duration)
			if err := s.Recruit("blue", 1); err == nil || err.Error() != "Town on cooldown" {
				t.Fatalf("Missing shared cooldown: %v", err)
			}
			advance(t, s, 1)
			if err := s.Recruit("blue", 1); err != nil {
				t.Fatal(err)
			}
		})
	}
}

func TestMusterMixedQueues(t *testing.T) {
	m := musterBoard()
	m.Cells[1].TownLevel, m.Cells[2].TownLevel = 2, 3
	s := New(m)
	reject := func(id, action string, at int, want string) {
		t.Helper()
		before, _ := json.Marshal(s)
		err := s.Tactic("blue", id, action, at)
		after, _ := json.Marshal(s)
		if err == nil || err.Error() != want || string(before) != string(after) {
			t.Fatalf("Expected rejection %s without mutation, got %v", want, err)
		}
	}
	reject("town", "recruit-artillery", 1, "Town level too low")
	reject("town", "recruit-cavalry", 3, "Town level too low")
	reject("town", "recruit-artillery", 46, "Not your town")
	reject("town", "recruit-cavalry", 27, "Not your town")
	reject("missing", "recruit-cavalry", 1, "Not your unit")
	if err := s.Tactic("blue", "town", "recruit-cavalry", 1); err != nil {
		t.Fatal(err)
	}
	if err := s.Tactic("blue", "town", "recruit-artillery", 2); err != nil {
		t.Fatal(err)
	}
	reject("town", "recruit", 1, "Town already recruiting")
	reject("town", "recruit-cavalry", 2, "Town already recruiting")
	reject("town", "recruit", 3, "Recruitment limit reached")
	advance(t, s, 60)
	startMuster(t, s, "blue", 3)
	advance(t, s, 45)
	if len(s.Units) != 5 || s.Units[2].Kind != "cavalry" || s.Units[3].Kind != "artillery" || s.Units[4].Kind != "infantry" {
		t.Fatalf("Incorrect mixed queue: %+v", s.Units)
	}
}

func TestMusterKindValidation(t *testing.T) {
	s := New(musterBoard())
	s.Cells[1].TownLevel = 3
	s.Minute = 67
	for _, tc := range []struct {
		kind  string
		until int
		valid bool
	}{
		{"", 52, true}, {"infantry", 52, true}, {"cavalry", 67, true}, {"artillery", 97, true},
		{"artillery", 52, false}, {"cavalry", 97, false}, {"artillery", 0, false}, {"cavalry", 0, true}, {"other", 0, false},
	} {
		s.Musters = []Muster{{Side: "blue", At: 1, Kind: tc.kind, Until: tc.until, ReadyAt: 187}}
		if err := ValidateState(s); (err == nil) != tc.valid {
			t.Fatalf("Unexpected save check for %+v: %v", tc, err)
		}
	}
}

func TestMusterGunsBlocked(t *testing.T) {
	m := musterBoard()
	m.Cells[0] = Cell{Terrain: "town", Objective: true, Owner: "blue", TownLevel: 3}
	m.Cells[1].Owner = "red"
	m.Cells[8] = Cell{Terrain: "river"}
	s := New(m)
	if err := s.Tactic("blue", "town", "recruit-artillery", 0); err != nil {
		t.Fatal(err)
	}
	advance(t, s, 90)
	if !strings.Contains(s.Events[len(s.Events)-1].Text, "炮兵已完成训练") {
		t.Fatal("Wrong waiting report")
	}
	advance(t, s, 91)
	if len(s.Musters) != 1 || s.Musters[0].Kind != "artillery" || s.Musters[0].Until != 90 {
		t.Fatal("Lost pending guns")
	}
	s.Cells[8] = Cell{Terrain: "plain"}
	advance(t, s, 1)
	if len(s.Musters) != 0 || len(s.Units) != 3 || s.Units[2].Kind != "artillery" || !s.Units[2].AutoBarrage || s.Units[2].At != 8 {
		t.Fatal("Wrong delayed gun deployment")
	}
}
