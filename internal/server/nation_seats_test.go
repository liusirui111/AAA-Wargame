package server

import (
	"reflect"
	"slices"
	"testing"
	"wargame/internal/engine"
)

func TestNationSeatsScheduling(t *testing.T) {
	r := room{seats: []seat{{Nation: "germany", conn: &client{}}, {Nation: "germany", conn: &client{}}, {Nation: "austria"}, {Nation: "russia", conn: &client{}}}}
	check := func(want ...string) {
		t.Helper()
		var got []string
		r.planUnattended(func(n string) { got = append(got, n) })
		if !slices.Equal(got, want) {
			t.Fatalf("Planned %v instead of %v", got, want)
		}
	}
	check("austria")
	r.seats[0].conn = nil
	check("austria")
	r.seats[1].conn = nil
	check("germany", "austria")
	r.seats[2].conn = &client{}
	check("germany")
	r.seats[0].conn = &client{}
	check()
	r.seats = r.seats[:1]
	check("austria", "russia")
}

func TestNationSeatsRoomStep(t *testing.T) {
	for _, solo := range []bool{true, false} {
		r := votingRoom(t)
		m := r.state.Scenario
		m.Theater = "east"
		m.Units[0].Nation = "russia"
		m.Units[1].Nation = "germany"
		u := m.Units[1]
		u.ID, u.Nation, u.At = "a", "austria", 39
		m.Units = append(m.Units, u)
		r.state = engine.New(m)
		r.solo = solo
		r.seats = r.seats[:1]
		r.seats[0].Nation = "russia"
		if !solo {
			r.seats = append(r.seats, seat{ID: "p2", Side: "red", Nation: "germany", Name: "乙", Digest: digest("two"), conn: &client{out: make(chan packet, 8)}})
		}
		expected := engine.New(m)
		r.speed = 11
		for i := 0; i < r.speed; i++ {
			if i%10 == 0 {
				if solo {
					expected.PlanNation("germany")
				}
				expected.PlanNation("austria")
			}
			expected.Step("")
		}
		r.step()
		if !reflect.DeepEqual(expected.Units, r.state.Units) || r.state.Minute != 11 || !reflect.DeepEqual(expected.Musters, r.state.Musters) {
			t.Fatalf("Wrong national AI schedule, solo=%t", solo)
		}
		if err := r.save(); err != nil {
			t.Fatal(err)
		}
		if _, err := loadSnapshot(r.path(), r.code); err != nil {
			t.Fatal(err)
		}
		r.seats[0].Nation = "germany"
		if err := r.save(); err != nil {
			t.Fatal(err)
		}
		if _, err := loadSnapshot(r.path(), r.code); err == nil || err.Error() != "invalid saved nation" {
			t.Fatal("Mismatched saved seat accepted")
		}
	}
}
