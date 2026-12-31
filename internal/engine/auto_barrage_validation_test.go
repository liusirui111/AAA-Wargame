package engine

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestBarrageFlagsScenario(t *testing.T) {
	m := testBoard()
	m.Units[0].Kind = "artillery"
	if err := Validate(m); err != nil {
		t.Fatal(err)
	}
	for _, flags := range [][2]bool{{true, false}, {false, true}, {true, true}} {
		m.Units[0].AutoBarrage, m.Units[0].AutoAim = flags[0], flags[1]
		if Validate(m) == nil {
			t.Fatalf("Scenario injected automatic fire flags %v", flags)
		}
	}
}

func TestBarrageFlagsSave(t *testing.T) {
	for _, tc := range []struct {
		name string
		edit func(*Unit)
	}{
		{"legacy", func(u *Unit) { u.AutoBarrage = false }},
		{"enabled", func(u *Unit) {}},
		{"march", func(u *Unit) { u.Path, u.Progress = []int{1}, 0.5 }},
		{"withdraw", func(u *Unit) {
			u.Stance, u.Path, u.Aim, u.Until = "withdraw", []int{1}, 1, 30
		}},
		{"manual", func(u *Unit) {
			u.Stance, u.Aim, u.Until, u.ReadyAt, u.Supply = "barrage", 4, 8, 60, 75
		}},
		{"automatic", func(u *Unit) {
			// 准备中可能丢失目标视野，落弹前由战斗逻辑重新确认。
			u.Stance, u.Aim, u.Until, u.ReadyAt, u.Supply, u.AutoAim = "barrage", 4, 8, 60, 75, true
		}},
		{"disabled-on-cooldown", func(u *Unit) {
			u.AutoBarrage, u.ReadyAt, u.Supply = false, 60, 75
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s := New(testBoard())
			u := &s.Units[0]
			u.Kind, u.AutoBarrage = "artillery", true
			tc.edit(u)
			raw := intelJSON(t, s)
			var restored State
			if err := json.Unmarshal([]byte(raw), &restored); err != nil {
				t.Fatal(err)
			}
			if err := ValidateState(&restored); err != nil || intelJSON(t, &restored) != raw {
				t.Fatalf("Valid save rejected or changed: %v", err)
			}
		})
	}
}

func TestBarrageFlagsCorruptSave(t *testing.T) {
	for _, tc := range []struct {
		name string
		edit func(*Unit)
	}{
		{"infantry", func(u *Unit) { u.Kind = "infantry" }},
		{"cavalry", func(u *Unit) { u.Kind = "cavalry" }},
		{"idle-aim", func(u *Unit) { u.AutoAim = true }},
		{"withdraw-aim", func(u *Unit) {
			u.AutoAim, u.Stance, u.Path, u.Aim, u.Until = true, "withdraw", []int{1}, 1, 30
		}},
		{"disabled-aim", func(u *Unit) {
			u.AutoBarrage, u.AutoAim = false, true
			u.Stance, u.Aim, u.Until, u.ReadyAt, u.Supply = "barrage", 4, 8, 60, 75
		}},
		{"invalid-cooldown", func(u *Unit) {
			u.AutoAim, u.Stance, u.Aim, u.Until, u.ReadyAt, u.Supply = true, "barrage", 4, 8, 61, 75
		}},
		{"out-of-range", func(u *Unit) {
			u.AutoAim, u.Stance, u.Aim, u.Until, u.ReadyAt, u.Supply = true, "barrage", 5, 8, 60, 75
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s := New(testBoard())
			u := &s.Units[0]
			u.Kind, u.AutoBarrage = "artillery", true
			tc.edit(u)
			if ValidateState(s) == nil {
				t.Fatal("Corrupt automatic fire state accepted")
			}
		})
	}
}

func TestBarrageFlagsVisibility(t *testing.T) {
	s := New(testBoard())
	u := &s.Units[0]
	u.Kind, u.Stance, u.Aim, u.Until, u.ReadyAt, u.Supply = "artillery", "barrage", 4, 8, 60, 75
	for _, tc := range []struct {
		name, winner string
		at, count    int
	}{{"hidden", "", 47, 1}, {"observed", "", 2, 2}, {"final", "red", 47, 2}} {
		t.Run(tc.name, func(t *testing.T) {
			s.Winner, s.Units[1].At = tc.winner, tc.at
			u.AutoBarrage, u.AutoAim = false, false
			before := intelJSON(t, s.ViewFor("red"))
			u.AutoBarrage, u.AutoAim = true, true
			view := s.ViewFor("red")
			raw := intelJSON(t, view)
			if len(view.Units) != tc.count || raw != before || strings.Contains(raw, "autoAim") || strings.Contains(raw, "autoBarrage") {
				t.Fatal("Automatic fire flags changed the enemy snapshot")
			}
			own := s.ViewFor("blue").Units[0]
			if !own.AutoBarrage || !own.AutoAim || own.Aim != 4 {
				t.Fatal("Automatic fire data missing from own snapshot")
			}
		})
	}
}

func TestBarrageFlagsRiver(t *testing.T) {
	m := testBoard()
	m.Units[0].Kind, m.Cells[4].Terrain = "artillery", "river"
	s := New(m)
	s.Units[0].AutoBarrage = true
	if err := s.Tactic("blue", "b", "barrage", 4); err != nil {
		t.Fatal(err)
	}
	if err := ValidateState(s); err != nil {
		t.Fatalf("Manual area fire rejected: %v", err)
	}
	s.Units[0].AutoAim = true
	if ValidateState(s) == nil {
		t.Fatal("Accepted an automatic target on impassable water")
	}
}

func TestBarrageFlagsArmyRestore(t *testing.T) {
	m := testBoard()
	m.Units[0].Kind, m.Units[1].At = "artillery", 4
	m.Cells[3] = Cell{Terrain: "town", Objective: true, Owner: "blue"}
	s := New(m)
	if err := s.CommandArmy("blue", ArmyOrder{Action: "form", ArmyID: 1, UnitIDs: []string{"b"}}); err != nil {
		t.Fatal(err)
	}
	before := intelJSON(t, s.ViewFor("red"))
	if err := s.CommandArmy("blue", ArmyOrder{Action: "fire-on", ArmyID: 1}); err != nil {
		t.Fatal(err)
	}
	if intelJSON(t, s.ViewFor("red")) != before {
		t.Fatal("Enabling automatic fire changed the opponent's view")
	}
	s.Step("")
	var restored State
	if err := json.Unmarshal([]byte(intelJSON(t, s)), &restored); err != nil {
		t.Fatal(err)
	}
	if err := ValidateState(&restored); err != nil {
		t.Fatal(err)
	}
	gun := &restored.Units[0]
	if !gun.AutoBarrage || !gun.AutoAim || gun.Aim != 4 || gun.Stance != "barrage" {
		t.Fatalf("Automatic preparation missing after restore: %+v", gun)
	}
	before = intelJSON(t, restored.ViewFor("red"))
	if err := restored.Tactic("blue", "b", "auto-barrage", 0); err != nil {
		t.Fatal(err)
	}
	if err := ValidateState(&restored); err != nil {
		t.Fatal(err)
	}
	if gun.AutoBarrage || gun.AutoAim || gun.Stance != "" || gun.ReadyAt != 30 || gun.Supply != 75 ||
		len(restored.Armies[0].Manual) != 0 || intelJSON(t, restored.ViewFor("red")) != before {
		t.Fatal("Disabling automatic fire changed unrelated state or leaked the order")
	}

	// 同一炮击在另一条存档分支中失去城镇观察，读档不应恢复已经丢失的视野。
	s.Cells[3].Owner = ""
	s.UpdateIntel()
	var fog State
	if err := json.Unmarshal([]byte(intelJSON(t, s)), &fog); err != nil {
		t.Fatal(err)
	}
	if err := ValidateState(&fog); err != nil || fog.ViewFor("blue").Visible[4] {
		t.Fatalf("Invalid restored visibility during preparation: %v", err)
	}
	advance(t, &fog, 7)
	if fog.Units[1].HP != 100 || fog.Units[0].AutoAim || !fog.Units[0].AutoBarrage {
		t.Fatal("Restored artillery fired on a stale contact or lost its fire setting")
	}
}

func TestBarrageCooldownSaveBoundary(t *testing.T) {
	for _, auto := range []bool{false, true} {
		for _, gap := range []int{21, 22, 23, 51, 52, 53} {
			s := New(batteryField())
			if auto {
				activate(t, s, "auto-barrage", 1)
			} else {
				activate(t, s, "barrage", 4)
			}
			advance(t, s, 7)
			u := &s.Units[0]
			if u.AutoAim != auto || u.Until != 8 || u.ReadyAt != 30 || u.Supply != 75 {
				t.Fatalf("Unexpected new barrage: %+v", u)
			}
			u.ReadyAt = 8 + gap
			var saved State
			if err := json.Unmarshal([]byte(intelJSON(t, s)), &saved); err != nil {
				t.Fatal(err)
			}
			err := ValidateState(&saved)
			if gap != 22 && gap != 52 {
				if err == nil {
					t.Fatalf("Accepted invalid cooldown gap %d", gap)
				}
				continue
			}
			if err != nil {
				t.Fatal(err)
			}
			advance(t, &saved, 1)
			if gun := saved.Units[0]; gun.ReadyAt != 8+gap || gun.Stance != "" || gun.Supply != 75 || saved.Units[1].HP != 91 {
				t.Fatalf("Incorrect restored barrage at gap %d: %+v", gap, gun)
			}
		}
	}
}
