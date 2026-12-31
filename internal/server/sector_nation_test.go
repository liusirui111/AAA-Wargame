package server

import (
	"encoding/json"
	"testing"

	"wargame/internal/engine"
)

// 两国各有一支北线步兵和一支中线步兵，同阵营共享军号。
func nationalSectorRoom(t *testing.T) (*room, *client, *client) {
	t.Helper()
	r, de, at, _ := organizeRoom(t, true)
	r.seats[0].Side, r.seats[0].Nation = "red", "germany"
	r.seats[1].Side, r.seats[1].Nation = "red", "austria"
	r.seats[2].Side, r.seats[2].Nation = "blue", "russia"
	m := r.state.Scenario
	m.Cells[0].Owner, m.Cells[0].Nation = "red", "germany"
	m.Cells[107].Owner, m.Cells[107].Nation = "blue", "russia"
	m.Units[0].Side, m.Units[0].Nation = "red", "germany"
	m.Units[1].Side, m.Units[1].Nation = "red", "germany"
	m.Units[2].Side, m.Units[2].Nation = "blue", "russia"
	for i, pos := range []int{26, 45} {
		u := m.Units[i]
		u.ID, u.Name, u.At, u.Nation = "at"+u.ID, "at"+u.Name, pos, "austria"
		m.Units = append(m.Units, u)
	}
	r.state = engine.New(m)
	r.rosterView("red")
	r.rosterView("blue")
	return r, de, at
}

func TestSectorNationalCommands(t *testing.T) {
	r, de, at := nationalSectorRoom(t)
	run := func(c *client, cmd command, want string) {
		t.Helper()
		before, _ := json.Marshal(r.state)
		if _, msg := r.command(c, cmd); msg != want {
			t.Fatalf("%s: got %q, want %q", cmd.Action, msg, want)
		}
		after, _ := json.Marshal(r.state)
		if want != "" && string(before) != string(after) {
			t.Fatal("Rejected command changed state")
		}
	}
	bad := organizePreview("a", "atb")
	bad.actorNation = "austria"
	run(de, bad, "Sector changed")
	run(de, organizePreview("a", "b"), "")
	run(at, organizePreview("ata", "atb"), "")
	run(at, organizePreview("ata", "atb"), "Already organized")
	if len(r.state.Armies) != 4 {
		t.Fatal("Expected four separate armies")
	}
	members := []string{"a", "b", "ata", "atb"}
	for i, a := range r.state.Armies {
		if a.ID != i+1 || a.Sector != i%2+1 || len(a.Members) != 1 || a.Members[0] != members[i] {
			t.Fatalf("Wrong sector allocation: %+v", a)
		}
	}
	for _, i := range []int{0, 2} {
		a := &r.state.Armies[i]
		a.Mode, a.Front = "defend", []int{27}
	}
	for _, action := range []string{"sector-pause", "sector-resume"} {
		cmd := command{Type: "army", ArmyID: 1, Action: action, ExpectedArmyIDs: json.RawMessage("[1,3]")}
		run(de, cmd, "Sector changed")
		cmd.ExpectedArmyIDs = json.RawMessage("[3]")
		run(de, cmd, "Sector changed")
		run(at, cmd, "")
		if r.state.Armies[0].Paused == r.state.Armies[2].Paused || r.state.Armies[2].Paused != (action == "sector-pause") {
			t.Fatal("Allied plan was modified")
		}
		cmd.ExpectedArmyIDs = nil
		run(de, cmd, "")
		if r.state.Armies[0].Paused != r.state.Armies[2].Paused {
			t.Fatal("Legacy request did not change own plan")
		}
	}
}

func TestSectorNationalCapacity(t *testing.T) {
	r, de, _ := nationalSectorRoom(t)
	for id := 1; id <= 7; id++ {
		u := r.state.Units[3]
		u.ID, u.At = "at"+string(rune('c'+id)), id
		r.state.Units = append(r.state.Units, u)
		r.state.Armies = append(r.state.Armies, engine.Army{ID: id, Side: "red", Mode: "idle", Members: []string{u.ID}})
	}
	if _, msg := r.command(de, organizePreview("a", "b")); msg != "Army limit reached" || len(r.state.Armies) != 7 {
		t.Fatalf("Slot allocation was not atomic: %q", msg)
	}
	for _, nation := range []string{"", "russia"} {
		if err := r.state.CommandArmy("red", engine.ArmyOrder{Action: "organize", Nation: nation}); err == nil {
			t.Fatal("Missing or mismatched country accepted")
		}
	}
}
