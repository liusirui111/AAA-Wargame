package engine

import (
	"os"
	"testing"
)

func TestLandPressure(t *testing.T) {
	for _, tc := range []struct{ hp, in, want int }{
		{100, 30, 30}, {50, 30, 20}, {25, 30, 15}, {25, 9, 9}, {15, 11, 11}, {1, 5, 5},
	} {
		if got := casualties(tc.hp, tc.in); got != tc.want {
			t.Fatalf("Wrong casualties at strength %d with pressure %d: got %d, want %d", tc.hp, tc.in, got, tc.want)
		}
	}
	s := New(landField("plain", 18, 20))
	s.Units[0].HP = 50
	s.Minute = 5
	s.battle([]int{-1, 0, 0}, nil)
	if v := s.Units[0]; v.HP != 31 || v.Disruption != 20 {
		t.Fatalf("Pressure or losses reduced twice: %+v", v)
	}
}

func TestConcentratedFireExposure(t *testing.T) {
	for _, kind := range []string{"cavalry", "artillery"} {
		s := New(landField("plain", 18, 20))
		s.Units[0].HP, s.Units[0].Kind = 50, kind
		s.Minute = 5
		s.battle([]int{-1, 0, 0}, nil)
		if s.Units[0].HP != 22 {
			t.Fatalf("Unexpected reduction for %s: %d", kind, s.Units[0].HP)
		}
	}
	s := New(landField("plain", 18))
	s.Units[0].HP = 50
	s.Minute = 5
	s.battle([]int{-1, 0}, nil)
	if s.Units[0].HP != 38 {
		t.Fatal("Single attack counted as concentration")
	}
}

func TestCampaignVeteranOnBridge(t *testing.T) {
	if os.Getenv("WARGAME_AI_GRAND") != "1" {
		t.Skip("Requires WARGAME_AI_GRAND=1 and Node 24")
	}
	s := New(aiMeasuredField(t))
	if err := s.Tactic("blue", "b7", "appoint", 1); err != nil {
		t.Fatal(err)
	}
	if err := s.Order("blue", "b7", campaignCell(40, 28)); err != nil {
		t.Fatal(err)
	}
	for m := 5; m <= 55; m += 5 {
		advance(t, s, 5)
		u, err := s.commanded("blue", "b7")
		if err != nil && u == nil {
			if m <= 36 {
				t.Fatalf("Vanguard destroyed at minute %d without opportunity to regroup", m)
			}
			t.Logf("Vanguard destroyed at minute %d", m)
			return
		}
		t.Logf("Minute %d: strength %d org %d xp %d stance %s until %d", m, u.HP, 100-u.Disruption, u.XP, u.Stance, u.RegroupUntil)
		// 溃退途中已停止作战，进城后才写入重整截止时间。
		if m == 35 && (u.XP < 25 || u.General != 1 || !u.Routed && u.RegroupUntil == 0) {
			t.Fatalf("No experienced survivors retreating: %+v", u)
		}
	}
}
