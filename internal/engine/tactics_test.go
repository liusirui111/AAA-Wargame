package engine

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"
)

func suppliedField() Scenario {
	m := testBoard()
	m.Cells[27].Owner = "blue"
	m.Cells[28] = Cell{Terrain: "town", Objective: true, Owner: "red"}
	return m
}

func activate(t *testing.T, s *State, action string, target int) {
	t.Helper()
	if err := s.Tactic("blue", "b", action, target); err != nil {
		t.Fatal(err)
	}
	if err := ValidateState(s); err != nil {
		t.Fatalf("Invalid state after %s: %v", action, err)
	}
}

func TestScoutIntelAndCooldown(t *testing.T) {
	m := suppliedField()
	m.Units[0].Kind, m.Units[1].At = "cavalry", 5
	s := New(m)
	if s.Vision("blue")[5] {
		t.Fatal("Unexpected visibility before scouting")
	}
	activate(t, s, "scout", -1)
	u := &s.Units[0]
	if u.Until != 45 || u.ReadyAt != 90 || u.Supply != 85 || !s.Vision("blue")[5] || s.Intel["blue"].Seen["r"].At != 5 {
		t.Fatal("Scouting did not update immediate intelligence or cost")
	}
	advance(t, s, 44)
	if !s.Vision("blue")[5] {
		t.Fatal("Scouting expired early")
	}
	advance(t, s, 1)
	if u.Stance != "" || s.Vision("blue")[5] || len(s.ViewFor("blue").Contacts) != 1 {
		t.Fatal("Expected last known contact after scouting")
	}
	advance(t, s, 44)
	if err := s.Tactic("blue", "b", "scout", -1); err == nil || err.Error() != "Tactic on cooldown" {
		t.Fatal("Unexpected cooldown")
	}
	advance(t, s, 1)
	activate(t, s, "scout", -1)
	issue(t, s, 0, 1)
	if u.Stance != "" || u.ReadyAt != 180 || s.Vision("blue")[5] || len(s.ViewFor("blue").Contacts) != 1 {
		t.Fatal("Order did not immediately remove bonus vision")
	}
}

func TestDigAndWithdraw(t *testing.T) {
	s := New(suppliedField())
	issue(t, s, 0, 8)
	advance(t, s, 3)
	activate(t, s, "dig", -1)
	u, v := &s.Units[0], &s.Units[1]
	advance(t, s, 29)
	if u.Progress != 0 || len(u.Path) != 0 || s.damage(u, v) != 6 || s.damage(v, u) != 12 {
		t.Fatal("Unexpected construction effects")
	}
	advance(t, s, 1)
	if u.Stance != "dig" || s.damage(u, v) != 12 || s.damage(v, u) != 7 {
		t.Fatal("Entrenchment did not take effect at minute 30")
	}
	issue(t, s, 0, 8)
	if u.Stance != "" || s.damage(v, u) != 12 {
		t.Fatal("March did not remove entrenchment")
	}
	m := suppliedField()
	m.Units[0].At, m.Units[1].At = 1, 0
	s = New(m)
	activate(t, s, "withdraw", 2)
	advance(t, s, 5)
	if s.Units[0].HP != 88 || s.Units[1].HP != 100 || s.Units[0].Progress == 0 {
		t.Fatal("Withdrawal must permit incoming fire without returning fire")
	}
	advance(t, s, 19)
	if s.Units[0].At != 2 || s.Units[0].Stance != "" || s.Units[0].Fighting {
		t.Fatal("Withdrawal failed to disengage")
	}
}

func TestBlindBarrageAndIsolation(t *testing.T) {
	m := suppliedField()
	m.Units[0].Kind, m.Units[1].At = "artillery", 4
	m.Units[1].Name = "隐蔽守军"
	m.Units = append(m.Units, Unit{ID: "r2", Name: "隐蔽预备队", Side: "red", Kind: "infantry", At: 5, HP: 100, Supply: 100, Morale: 100})
	hit := New(m)
	m.Units[1].At, m.Units[2].At = 6, 7
	miss := New(m)
	for _, s := range []*State{hit, miss} {
		activate(t, s, "barrage", 4)
		if u := s.Units[0]; u.Until != 8 || u.ReadyAt != 60 || u.Supply != 75 || u.Aim != 4 {
			t.Fatal("Incorrect barrage preparation")
		}
		advance(t, s, 7)
		if s.Units[1].HP != 100 || s.Units[2].HP != 100 {
			t.Fatal("Barrage landed early")
		}
		advance(t, s, 1)
		if u := s.Units[0]; u.Stance != "" || u.ReadyAt != 60 || u.Supply != 75 {
			t.Fatal("Incorrect barrage completion")
		}
	}
	if hit.Units[1].HP != 71 || hit.Units[2].HP != 86 || miss.Units[1].HP != 100 || miss.Units[2].HP != 100 {
		t.Fatal("Incorrect blast radius or damage")
	}
	if !reflect.DeepEqual(hit.ViewFor("blue"), miss.ViewFor("blue")) {
		t.Fatal("Blind fire disclosed whether it hit an enemy")
	}
	if hit.Units[0].XP != 0 || miss.Units[0].XP != 0 || hit.Units[1].XP != 3 || hit.Units[2].XP != 3 {
		t.Fatal("Barrage disclosed hidden hits via experience or missed defender XP")
	}
	for _, e := range hit.ViewFor("red").Events {
		if strings.Contains(e.Text, "蓝军") || e.At != nil && *e.At == 0 {
			t.Fatalf("Enemy artillery disclosed: %+v", e)
		}
	}
	s := New(m)
	activate(t, s, "barrage", 4)
	activate(t, s, "cancel", -1)
	advance(t, s, 8)
	if u := s.Units[0]; u.Stance != "" || u.Supply != 77 || u.ReadyAt != 60 {
		t.Fatal("Cancellation refunded the barrage")
	}
}

func TestFogOrdersAndPrivateHistory(t *testing.T) {
	m := suppliedField()
	m.Units[0].Kind = "artillery"
	m.Units[1].At = 3
	a := New(m)
	m.Units[1].At = 6
	b := New(m)
	for _, s := range []*State{a, b} {
		advance(t, s, 5)
		if s.Units[1].HP != 100 || s.Units[0].Fighting {
			t.Fatal("Artillery automatically fired into fog")
		}
		issue(t, s, 0, 7)
		for _, id := range []string{"r", "unknown", "contact:3"} {
			for _, err := range []error{s.Order("blue", id, 1), s.Tactic("blue", id, "dig", -1)} {
				if err == nil || err.Error() != "Not your unit" {
					t.Fatal("Enemy ID query disclosed a unit")
				}
			}
		}
	}
	for range 100 {
		a.reportSide("red", "隐蔽行动。")
	}
	if !reflect.DeepEqual(a.ViewFor("blue"), b.ViewFor("blue")) || len(a.Units[0].Path) != 7 {
		t.Fatal("Hidden enemy affected order or public history")
	}
	if err := ValidateState(a); err != nil {
		t.Fatal(err)
	}
}

func TestSupplyBridgeCutAndRestoration(t *testing.T) {
	m := suppliedField()
	for i := 16; i < 24; i++ {
		m.Cells[i].Terrain = "river"
	}
	m.Cells[19].Terrain = "bridge"
	m.Units[1].At = 19
	m.Units[0].Morale, m.Units[0].Supply = 75, 80
	s := New(m)
	if !s.Units[0].CutOff {
		t.Fatal("Enemy-held crossing did not interrupt supply")
	}
	issue(t, s, 1, 11)
	advance(t, s, 23)
	if u := s.Units[0]; u.Morale != 75 || u.Supply != 76 || !u.CutOff {
		t.Fatalf("Unexpected isolated unit: %+v", u)
	}
	advance(t, s, 1)
	if s.Units[0].CutOff {
		t.Fatal("Vacated bridge should restore supply")
	}
	advance(t, s, 1)
	if u := s.Units[0]; u.Supply != 78 || u.Morale != 77 {
		t.Fatal("Restored supply did not permit recovery")
	}
}

func TestInvalidTacticsAreAtomic(t *testing.T) {
	for _, tc := range []struct {
		kind, action string
		at, supply   int
		want         string
	}{
		{"infantry", "unknown", -1, 100, "Invalid tactic"},
		{"infantry", "barrage", 2, 100, "Wrong unit kind"},
		{"artillery", "dig", -1, 100, "Wrong unit kind"},
		{"infantry", "scout", -1, 100, "Wrong unit kind"},
		{"infantry", "dig", 2, 100, "Invalid target"},
		{"cavalry", "scout", 0, 100, "Invalid target"},
		{"artillery", "barrage", 48, 100, "Invalid target"},
		{"artillery", "barrage", 1, 100, "Barrage out of range"},
		{"artillery", "barrage", 5, 100, "Barrage out of range"},
		{"artillery", "barrage", 4, 24, "Insufficient supply"},
		{"cavalry", "scout", -1, 14, "Insufficient supply"},
		{"infantry", "cancel", 1, 100, "Invalid target"},
		{"infantry", "withdraw", 2, 100, "Invalid withdrawal"},
		{"infantry", "withdraw", -1, 100, "Invalid withdrawal"},
	} {
		m := suppliedField()
		m.Units[0].Kind, m.Units[0].Supply = tc.kind, tc.supply
		s := New(m)
		issue(t, s, 0, 8)
		before, _ := json.Marshal(s)
		err := s.Tactic("blue", "b", tc.action, tc.at)
		after, _ := json.Marshal(s)
		if err == nil || err.Error() != tc.want || string(before) != string(after) {
			t.Fatalf("Invalid tactic changed state or error: %v, %v", tc, err)
		}
	}
}

func TestBothSidesCanWinSimultaneousArrival(t *testing.T) {
	m := suppliedField()
	m.Units[1].At = 2
	winners := map[string]bool{}
	for start := range 16 {
		s := New(m)
		advance(t, s, start)
		issue(t, s, 0, 1)
		issue(t, s, 1, 1)
		advance(t, s, 23)
		// 额外一支雾外部队不应改变另一端桥头的抢格结果。
		other := *s
		other.Units = append([]Unit{{ID: "hidden", Name: "预备队", Kind: "infantry", At: 47, Side: "red", HP: 100, Supply: 100, Morale: 100}}, s.Units...)
		other.Events = nil
		other.Intel = nil
		other.Cells = append([]Cell(nil), s.Cells...)
		advance(t, &other, 1)
		data, err := json.Marshal(s)
		if err != nil {
			t.Fatal(err)
		}
		var copy State
		if err := json.Unmarshal(data, &copy); err != nil {
			t.Fatal(err)
		}
		advance(t, s, 1)
		advance(t, &copy, 1)
		if !reflect.DeepEqual(*s, copy) {
			t.Fatal("Simultaneous arrival diverged after restore")
		}
		if !reflect.DeepEqual(s.Units, other.Units[1:]) {
			t.Fatal("A distant unit changed local arrival order")
		}
		for _, u := range s.Units {
			if u.At == 1 {
				winners[u.Side] = true
			}
		}
	}
	if len(winners) != 2 {
		t.Fatal("Simultaneous arrivals always favor one side")
	}
}

func TestBarrageOnVolleyAndFriendlyFire(t *testing.T) {
	// 本场景无将领、晋级和战术加成，按轮初兵力、士气、补给和地形独立核算单次火力。
	fire := func(base int, u Unit, cover int) int {
		power := base * (100 + u.HP) * (100 + u.Morale) / 400
		return power * (100 + u.Supply) * cover / 2_000_000
	}
	checkRound := func(t *testing.T, before, after Unit, direct, blast int) {
		t.Helper()
		// 每方只有一股直射，与区域炮击合并后只折算一次压制。两方都以均衡军令开火。
		total := direct + blast
		suppressed := 0
		if before.Disruption > 0 {
			suppressed = total / 2
		}
		loss := total - suppressed
		stress := before.Disruption + 3 + 2 + max(0, total-10) + 2*suppressed
		if after.HP != before.HP-loss || after.Disruption != stress || after.Morale != before.Morale-(loss+1)/2 ||
			after.Supply != before.Supply-3 || after.XP != before.XP+8 {
			t.Fatalf("%s: direct=%d blast=%d suppressed=%d, want HP=%d disruption=%d, got %+v", before.ID, direct, blast, suppressed, before.HP-loss, stress, after)
		}
	}
	for _, tc := range []struct {
		name, terrain string
		cover         int
		clear         bool
	}{
		{"continuous", "plain", 100, false},
		{"undisrupted", "plain", 100, true},
		{"oddParts", "forest", 80, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			m := suppliedField()
			m.Units[0].Kind = "artillery"
			m.Units[1].At = 3
			m.Cells[2].Terrain = tc.terrain
			m.Units = append(m.Units, Unit{ID: "watch", Name: "观察哨", Side: "blue", Kind: "cavalry", At: 2, HP: 100, Morale: 100, Supply: 100})
			s := New(m)
			advance(t, s, 2)
			activate(t, s, "barrage", 3)
			advance(t, s, 3)
			// 第五分钟只有步骑互射，火炮仍在准备。
			checkRound(t, m.Units[1], s.Units[1], 10, 0)
			checkRound(t, m.Units[2], s.Units[2], 12*tc.cover/100, 0)
			fifthEnemy, fifthFriend := s.Units[1], s.Units[2]
			advance(t, s, 4)
			if !reflect.DeepEqual(fifthEnemy, s.Units[1]) || !reflect.DeepEqual(fifthFriend, s.Units[2]) ||
				s.Units[0].Stance != "barrage" || s.Units[0].Until != 10 || s.Units[0].Supply != 75 {
				t.Fatal("Unexpected change before barrage impact")
			}
			if tc.clear {
				// 仅在独立对照局清除第九分钟的混乱，保留相同的兵力、士气、经验和补给。
				s.Units[1].Disruption, s.Units[2].Disruption = 0, 0
			}
			gun, enemy, friend := s.Units[0], s.Units[1], s.Units[2]
			center, splash := fire(34, gun, 100), fire(16, gun, tc.cover)
			toEnemy, toFriend := fire(10, friend, 100), fire(12, enemy, tc.cover)
			// 林地让骑兵首轮少受伤，次轮直射和中心炮击均为奇数，可识别分项取整。
			if tc.terrain == "forest" && (center%2 != 1 || toEnemy%2 != 1) {
				t.Fatal("Expected two odd hits on the same target")
			}
			advance(t, s, 1)
			if u := s.Units[0]; u.Supply != 75 || u.XP != 0 || u.Stance != "" || u.ReadyAt != 62 || u.Disruption != 4 {
				t.Fatalf("Unexpected barrage expenditure or extra direct shot: %+v", u)
			}
			if tc.clear && (s.Units[1].HP != enemy.HP-(center+toEnemy) || s.Units[2].HP != friend.HP-(splash+toFriend)) {
				t.Fatal("Barrage and simultaneous volley applied inconsistent damage")
			}
			checkRound(t, enemy, s.Units[1], toEnemy, center)
			checkRound(t, friend, s.Units[2], toFriend, splash)
		})
	}
}

func TestStanceAndIntelValidation(t *testing.T) {
	modifiers := []func(*State){
		func(s *State) { s.Units[0].Stance = "foreign" },
		func(s *State) { s.Units[0].Stance = "scout" },
		func(s *State) { s.Units[0].Stance = "barrage" },
		func(s *State) { s.Units[0].Stance = "withdraw" },
		func(s *State) { s.Units[0].Until = 20 },
		func(s *State) { s.Units[0].ReadyAt = -5 },
		func(s *State) { s.Visible = []bool{true} },
		func(s *State) { s.Intel["blue"] = nil },
		func(s *State) { s.Intel["red"].Seen["b"] = Contact{At: len(s.Cells), Kind: "infantry"} },
		func(s *State) { s.Events[0].Audience = "unknown" },
		func(s *State) { at := -1; s.Events[0].At = &at },
		func(s *State) { s.Events = make([]Event, 4*eventLimit+1) },
	}
	for i, modify := range modifiers {
		s := New(suppliedField())
		modify(s)
		if ValidateState(s) == nil {
			t.Fatalf("Accepted corrupt save %d", i)
		}
	}
	s := New(suppliedField())
	activate(t, s, "dig", -1)
	if err := s.Tactic("blue", "b", "dig", -1); err == nil || err.Error() != "Tactic already active" {
		t.Fatal("Repeated dig order reset the action")
	}
	if Validate(s.Scenario) == nil {
		t.Fatal("Accepted active stance as a new scenario")
	}
}
