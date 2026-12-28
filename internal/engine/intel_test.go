package engine

import (
	"encoding/json"
	"reflect"
	"slices"
	"strings"
	"testing"
)

func TestIntelVision(t *testing.T) {
	s := &State{Scenario: testBoard(), Minute: 44}
	u := &s.Units[0]
	for _, tc := range []struct {
		kind, terrain, stance string
		radius                int
	}{
		{"artillery", "plain", "", 1},
		{"infantry", "plain", "", 2},
		{"cavalry", "plain", "", 3},
		{"infantry", "hill", "", 3},
		{"cavalry", "hill", "scout", 6},
	} {
		u.Kind, u.Stance, u.Until = tc.kind, tc.stance, 45
		for _, at := range []int{0, 7, 18, 27, 40, 46} {
			u.At = at
			s.Cells[at].Terrain = tc.terrain
			visible := s.Vision("blue")
			for i := range s.Cells {
				if visible[i] != (s.distance(at, i) <= tc.radius) {
					t.Fatalf("Unexpected vision from %d to %d for %+v", at, i, tc)
				}
			}
			s.Cells[at].Terrain = "plain"
		}
	}
	u.At = 0
	s.Minute = 45
	if s.Vision("blue")[4] {
		t.Fatal("Expired scout still increases range")
	}
	for _, terrain := range []string{"forest", "trench"} {
		u = &s.Units[0]
		s.Cells[1].Terrain, s.Cells[2].Terrain = terrain, terrain
		u.Kind, u.Stance = "infantry", ""
		if v := s.Vision("blue"); !v[1] || v[2] {
			t.Fatalf("Unexpected concealment in %s", terrain)
		}
		u.Kind = "artillery"
		if !s.Vision("blue")[1] {
			t.Fatalf("Adjacent artillery missed %s", terrain)
		}
		s.Units = append(s.Units, Unit{Side: "blue", Kind: "infantry", At: 3})
		if !s.Vision("blue")[2] {
			t.Fatal("Friendly observer failed to share vision")
		}
		s.Units = s.Units[:2]
	}
}

func TestIntelTownVisionLargeMap(t *testing.T) {
	s := &State{Scenario: Scenario{Width: 96, Height: 64, Cells: make([]Cell, 96*64)}}
	s.Cells[96] = Cell{Terrain: "town", Owner: "blue"}
	s.Cells[480] = Cell{Terrain: "town", Objective: true}
	s.Cells[960] = Cell{Terrain: "bridge", Objective: true, Owner: "blue"}
	s.Cells[1920] = Cell{Terrain: "town", Objective: true, Owner: "red"}
	for _, town := range []int{0, 32*96 + 48, 33*96 + 48, 96*64 - 1} {
		s.Cells[town] = Cell{Terrain: "town", Objective: true, Owner: "blue"}
		for at, seen := range s.Vision("blue") {
			if seen != (s.distance(town, at) <= 1) {
				t.Fatalf("Incorrect town visibility from %d to %d", town, at)
			}
		}
		s.Cells[town] = Cell{}
	}
}

func TestIntelTownTransfer(t *testing.T) {
	s := &State{Scenario: testBoard(), Minute: 10}
	s.Cells[27] = Cell{Terrain: "town", Objective: true, Owner: "blue"}
	s.Cells[28].Terrain = "forest"
	s.Units[0].At, s.Units[1].At = 27, 28
	s.UpdateIntel()
	s.Units[0].At = 0
	s.UpdateIntel()
	if v := s.ViewFor("blue"); v.Visible[29] || !v.Visible[28] || len(v.Units) != 2 || s.KnownOccupancy("blue")[28] != 2 {
		t.Fatal("Departure must leave only the town patrol in this area")
	}
	s.Cells[27].Owner = "red"
	s.Minute++
	s.UpdateIntel()
	want := []Contact{{At: 28, Kind: "infantry", Minute: 10}}
	if v := s.ViewFor("blue"); v.Visible[27] || v.Visible[28] || len(v.Units) != 1 || !slices.Equal(v.Contacts, want) || s.KnownOccupancy("blue")[28] != 0 {
		t.Fatal("Previous owner retained town vision or lost the last sighting")
	}
	before := intelJSON(t, s.ViewFor("blue"))
	s.Units[1].At = 47
	s.UpdateIntel()
	if !s.Vision("red")[28] || intelJSON(t, s.ViewFor("blue")) != before {
		t.Fatal("Town patrol did not transfer cleanly")
	}
	s.Cells[27].Owner = "blue"
	s.UpdateIntel()
	if len(s.ViewFor("blue").Contacts) != 0 || s.Vision("red")[28] {
		t.Fatal("Recapture did not clear the old sighting or remove red vision")
	}
}

func TestIntelMustersAndCommanders(t *testing.T) {
	s := &State{Scenario: testBoard()}
	s.Units[1].At = 1
	s.Units[0].XP, s.Units[0].General = 32, 1
	s.Units[1].XP, s.Units[1].General = 58, 2
	s.Musters = []Muster{
		{Side: "blue", At: 27, Until: 30, ReadyAt: 120},
		{Side: "red", At: 28, Until: 60, ReadyAt: 150},
	}
	for _, winner := range []string{"", "draw"} {
		s.Winner = winner
		before := intelJSON(t, s)
		for i, side := range []string{"blue", "red"} {
			v := s.ViewFor(side)
			want := s.Musters
			if winner == "" {
				want = s.Musters[i : i+1]
				if v.Visible[27] || v.Visible[28] {
					t.Fatal("Recruitment alone granted vision")
				}
			}
			if !slices.Equal(v.Musters, want) || len(v.Units) != 2 {
				t.Fatalf("Unexpected projection for %s: %+v", side, v)
			}
			for _, u := range v.Units {
				if u.Side == side {
					if u.XP != s.Units[i].XP || u.General != s.Units[i].General {
						t.Fatal("Own command data missing")
					}
				} else if u.XP != 0 || u.General != 0 {
					t.Fatal("Enemy command data leaked")
				}
			}
			v.Musters[0].Until++
		}
		if len(s.ViewFor("other").Musters) != 0 || intelJSON(t, s) != before {
			t.Fatal("Muster queue leaked or projection changed the original")
		}
	}
}

func TestIntelRecruitmentInSight(t *testing.T) {
	m := testBoard()
	m.Cells[2] = Cell{Terrain: "town", Objective: true, Owner: "red"}
	s := New(m)
	blue := s.ViewFor("blue")
	if !blue.Visible[2] {
		t.Fatal("Fixture must expose the enemy town")
	}
	if err := s.Recruit("red", 2); err != nil {
		t.Fatal(err)
	}
	if len(s.ViewFor("red").Musters) != 1 || intelJSON(t, s.ViewFor("blue")) != intelJSON(t, blue) {
		t.Fatal("Recruitment or its event leaked to an observer")
	}
}

func intelJSON(t *testing.T, s *State) string {
	t.Helper()
	raw, err := json.Marshal(s)
	if err != nil {
		t.Fatal(err)
	}
	return string(raw)
}

func TestIntelProjection(t *testing.T) {
	s := &State{Scenario: testBoard(), Minute: 12, HoldSide: "red", HoldMinutes: 8}
	s.Cells[27].Owner = "red"
	s.Units[0].Path = []int{8, 16}
	s.Units = append(s.Units, Unit{
		ID: "secret-id", Name: "secret-name", Kind: "artillery", Side: "red", At: 2,
		HP: 51, Morale: 84, Supply: 95, Fighting: true, Progress: 0.3, Path: []int{3, 4},
		Stance: "barrage", Until: 20, Aim: 18, ReadyAt: 72, CutOff: true,
	})
	at := 0
	s.Events = []Event{
		{Text: "public"}, {Text: "blue only", Audience: "blue", At: &at},
		{Text: "red only", Audience: "red"}, {Text: "secret", Audience: "private"},
		{Text: "unknown", Audience: "other"},
	}
	s.UpdateIntel()
	before := intelJSON(t, s)
	v := s.ViewFor("blue")
	if v.Intel != nil || len(v.Contacts) != 0 || len(v.Units) != 2 || !reflect.DeepEqual(v.Units[0], s.Units[0]) {
		t.Fatalf("Unexpected projection: %+v", v)
	}
	want := Unit{ID: "contact:2", Kind: "artillery", Side: "red", At: 2, HP: 75, Aim: -1}
	if !reflect.DeepEqual(v.Units[1], want) {
		t.Fatalf("Unexpected visible enemy: %+v", v.Units[1])
	}
	if v.Visible[27] || v.Cells[27].Owner != "red" || v.HoldSide != "red" || v.HoldMinutes != 8 {
		t.Fatal("Incorrect public objective data")
	}
	if !reflect.DeepEqual(v.Events, []Event{{Text: "public"}, {Text: "blue only", At: &at}}) {
		t.Fatalf("Unexpected blue events: %+v", v.Events)
	}
	payload := intelJSON(t, v)
	for _, forbidden := range []string{"secret", "unknown", "red only", "红军", `"intel"`, `"audience"`} {
		if strings.Contains(payload, forbidden) {
			t.Fatalf("Payload leaked %q", forbidden)
		}
	}
	if got := s.KnownOccupancy("blue"); got[0] != 1 || got[47] != 0 || got[2] != 3 {
		t.Fatalf("Wrong occupancy indices: %v", got)
	}
	v.Cells[27].Owner, v.Units[0].Path[0], *v.Events[1].At = "", 1, 2
	if intelJSON(t, s) != before {
		t.Fatal("Projection mutated or shared state")
	}
	for _, tc := range []struct{ hp, bucket int }{
		{1, 25}, {25, 25}, {26, 50}, {50, 50}, {51, 75}, {75, 75}, {76, 100}, {100, 100},
	} {
		s.Units[2].HP = tc.hp
		if got := s.ViewFor("blue").Units[1].HP; got != tc.bucket {
			t.Errorf("HP %d reported as %d", tc.hp, got)
		}
	}
}

func TestIntelMemoryAndRestore(t *testing.T) {
	s := &State{Scenario: testBoard(), Minute: 10}
	s.Units[1].At = 2
	s.UpdateIntel()
	s.Minute, s.Units[0].At = 11, 40
	s.UpdateIntel()
	want := []Contact{{At: 2, Kind: "infantry", Minute: 10}}
	if !slices.Equal(s.ViewFor("blue").Contacts, want) || s.KnownOccupancy("blue")[2] != 0 {
		t.Fatal("Lost contact must be remembered without blocking routes")
	}
	var restored State
	if err := json.Unmarshal([]byte(intelJSON(t, s)), &restored); err != nil {
		t.Fatal(err)
	}
	restored.UpdateIntel()
	before := intelJSON(t, s.ViewFor("blue"))
	restored.Units[1].At, restored.Units[1].HP = 7, 5
	restored.UpdateIntel()
	if intelJSON(t, restored.ViewFor("blue")) != before {
		t.Fatal("Hidden movement or damage changed the restored view")
	}
	restored.Units = restored.Units[:1]
	restored.UpdateIntel()
	if intelJSON(t, restored.ViewFor("blue")) != before {
		t.Fatal("Unobserved death erased a contact")
	}
	restored.Minute = 69
	restored.UpdateIntel()
	if !slices.Equal(restored.ViewFor("blue").Contacts, want) {
		t.Fatal("Contact expired early")
	}
	restored.Minute++
	restored.UpdateIntel()
	if len(restored.ViewFor("blue").Contacts) != 0 || len(restored.Intel["blue"].Seen) != 0 {
		t.Fatal("Contact persisted after 60 minutes")
	}
	s.Units[1].At = 7
	s.Units[0].At = 0
	s.UpdateIntel()
	s.Units[0].At = 40
	s.UpdateIntel()
	if len(s.ViewFor("blue").Contacts) != 0 {
		t.Fatal("Cleared position reappeared after observer left")
	}
}

func TestIntelScoutOrdersAndExpiry(t *testing.T) {
	m := testBoard()
	m.Units[0].Kind, m.Units[1].At = "cavalry", 5
	s := New(m)
	redBefore := intelJSON(t, s.ViewFor("red"))
	if len(s.ViewFor("blue").Units) != 1 {
		t.Fatal("Enemy was visible before scouting")
	}
	if err := s.Tactic("blue", "b", "scout", -1); err != nil {
		t.Fatal(err)
	}
	if len(s.ViewFor("blue").Units) != 2 || intelJSON(t, s.ViewFor("red")) != redBefore {
		t.Fatal("Scouting should reveal the enemy only to the observer")
	}
	if err := s.Order("blue", "b", 8); err != nil {
		t.Fatal(err)
	}
	want := []Contact{{At: 5, Kind: "infantry", Minute: 0}}
	if v := s.ViewFor("blue"); len(v.Units) != 1 || !slices.Equal(v.Contacts, want) {
		t.Fatal("Changing orders while paused lost the last sighting")
	}

	s = New(m)
	if err := s.Tactic("blue", "b", "scout", -1); err != nil {
		t.Fatal(err)
	}
	for range 45 {
		s.Step("")
	}
	want[0].Minute = 44
	if v := s.ViewFor("blue"); v.Visible[5] || !slices.Equal(v.Contacts, want) {
		t.Fatalf("Wrong last sighting after scout expired: %+v", v.Contacts)
	}
}

func TestIntelHiddenGarrisonCannotChangeOrder(t *testing.T) {
	m := testBoard()
	var baseline string
	for _, at := range []int{47, 4} {
		m.Units[1].At = at
		s := New(m)
		if err := s.Order("blue", "b", 7); err != nil {
			t.Fatal(err)
		}
		v := s.ViewFor("blue")
		if !slices.Contains(v.Units[0].Path, 4) {
			t.Fatal("Route avoided a hidden position")
		}
		got := intelJSON(t, v)
		if baseline != "" && got != baseline {
			t.Fatal("Hidden garrison affected the order response")
		}
		baseline = got
	}
}

func TestIntelAnonymousContacts(t *testing.T) {
	s := &State{Scenario: testBoard()}
	s.Units[1].At = 2
	other := s.Units[1]
	other.At, other.ID, other.Name = 1, "alternate", "预备队"
	s.Units = append(s.Units, other)
	s.UpdateIntel()
	before := intelJSON(t, s.ViewFor("blue"))
	s.Units[1].At, s.Units[2].At = 1, 2
	s.UpdateIntel()
	if intelJSON(t, s.ViewFor("blue")) != before {
		t.Fatal("Swapping indistinguishable enemies revealed their identities")
	}
	s.Units[0].At = 40
	s.UpdateIntel()
	want := []Contact{{At: 1, Kind: "infantry"}, {At: 2, Kind: "infantry"}}
	if got := s.ViewFor("blue").Contacts; !slices.Equal(got, want) {
		t.Fatalf("Unexpected contact order: %+v", got)
	}
	s.Units[1].At = 41
	s.UpdateIntel()
	if v := s.ViewFor("blue"); len(v.Units) != 2 || !slices.Equal(v.Contacts, want[1:]) {
		t.Fatal("Reacquired enemy left a duplicate contact")
	}
}

func TestIntelEndAndAudience(t *testing.T) {
	s := &State{Scenario: testBoard(), Winner: "red"}
	for _, audience := range []string{"", "red", "blue", "other", "private"} {
		s.Events = append(s.Events, Event{Audience: audience, Text: "event-" + audience})
	}
	s.UpdateIntel()
	for _, side := range []string{"red", "blue"} {
		v := s.ViewFor(side)
		if slices.Contains(v.Visible, false) || !reflect.DeepEqual(v.Units, s.Units) || v.Intel != nil || len(v.Contacts) > 0 {
			t.Fatal("Invalid final map")
		}
		if !reflect.DeepEqual(v.Events, []Event{{Text: "event-"}, {Text: "event-" + side}}) {
			t.Fatalf("Wrong final audience for %s: %+v", side, v.Events)
		}
	}
	for _, side := range []string{"", "private", "other"} {
		v := s.ViewFor(side)
		if slices.Contains(v.Visible, true) || len(v.Units) != 0 || !reflect.DeepEqual(v.Events, []Event{{Text: "event-"}}) {
			t.Fatalf("Invalid audience received private data: %q", side)
		}
	}
}
