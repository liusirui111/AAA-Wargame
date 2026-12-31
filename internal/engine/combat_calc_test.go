package engine

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"
)

func combatDetail(t *testing.T, s *State, side string, minute, at int, shot bool, parts ...string) Event {
	t.Helper()
	var matches []Event
	for _, e := range s.ViewFor(side).Events {
		if e.Minute == minute && e.At != nil && *e.At == at && (e.From != nil) == shot && e.Calc != "" {
			matches = append(matches, e)
		}
	}
	if len(matches) != 1 || !strings.Contains(matches[0].Calc, "\n") {
		t.Fatalf("Expected one private calculation at %d for %s, got %+v", at, side, matches)
	}
	if matches[0].Category != "combat" {
		t.Fatalf("Unclassified combat calculation: %+v", matches[0])
	}
	for _, part := range parts {
		if !strings.Contains(matches[0].Calc, part) {
			t.Fatalf("Missing %q in %q", part, matches[0].Calc)
		}
	}
	return matches[0]
}

func TestCombatCalcPrivateFire(t *testing.T) {
	// 防御将领和完工工事会改变实际伤亡，但不能改变射手看到的原始火力。
	var first Event
	for _, fortified := range []bool{false, true} {
		s := New(landField("plain", 18))
		s.Minute = 30
		s.Units[0].Name = "隐蔽守军"
		s.Units[1].General, s.Units[1].XP = 1, 50
		want := 15
		if fortified {
			s.Units[0].General, s.Units[0].XP = 2, 100
			s.Units[0].Stance, s.Units[0].Until = "dig", 30
			want = 7
		}
		s.battle([]int{-1, 0}, nil)
		if got := 100 - s.Units[0].HP; got != want {
			t.Fatalf("Unexpected defender loss: %d", got)
		}
		e := combatDetail(t, s, "blue", 30, 19, true, "直射基础 12", "经验加成 +10%", "将领 ×115%", "命中原始火力 15")
		if e.Text != "蓝军向目视敌军开火。" || *e.From != 18 || strings.Contains(e.Calc, "隐蔽守军") {
			t.Fatalf("Unexpected shooter event: %+v", e)
		}
		if fortified && !reflect.DeepEqual(first, e) {
			t.Fatal("Private defensive modifiers leaked to the shooter")
		}
		first = e
		hit := combatDetail(t, s, "red", 30, 19, false, "受击合计", "实际损失")
		if e.Impact != nil || hit.Impact == nil || hit.Impact.Before != 100 || hit.Impact.After != 100-want {
			t.Fatal("Incorrect private casualty summary")
		}
		if strings.Contains(hit.Calc, "将领") || strings.Contains(hit.Calc, "蓝军") || strings.Contains(hit.Calc, "经验") {
			t.Fatal("Incoming report exposed the attacker")
		}
		for _, side := range []string{"blue", "red", "viewer"} {
			for _, event := range s.ViewFor(side).Events {
				if event.Calc != "" && (side == "viewer" || (event.From != nil) != (side == "blue")) {
					t.Fatalf("Foreign calculation sent to %s", side)
				}
			}
		}
	}
}

func TestCombatCalcTactics(t *testing.T) {
	m := landField("bridge", 18, 20, 17)
	m.Units[3].Kind = "artillery"
	s := New(m)
	s.Units[1].Disruption = 75
	s.Minute = 5
	s.battle([]int{-1, 0, 0, 0}, nil)
	// 夹击和协同合成百分之一百三十五，超宽支援乘百分之四十五，组织效率百分之七十五。
	for _, e := range s.ViewFor("blue").Events {
		if e.From != nil && *e.From == 18 {
			for _, part := range []string{"夹击 +20%", "步炮协同 +15%", "超宽支援 ×45%", "组织效率 ×75%", "综合射击效率 46%", "命中原始火力 5"} {
				if !strings.Contains(e.Calc, part) {
					t.Fatalf("Missing %q in %q", part, e.Calc)
				}
			}
			return
		}
	}
	t.Fatal("Missing supporting fire calculation")
}

func TestCombatCalcCasualties(t *testing.T) {
	s := New(landField("plain", 18, 20))
	s.Units[0].HP, s.Minute = 50, 5
	s.battle([]int{-1, 0, 0}, nil)
	combatDetail(t, s, "red", 5, 19, false, "受击合计 28", "密集火力减伤 9", "兵力 50 → 31", "组织度 100 → 80")

	s = New(landField("bridge", 18))
	advance(t, s, 5)
	combatDetail(t, s, "red", 5, 19, false, "开火消耗 3", "受击冲击 4", "桥面额外消耗 3", "组织度 100 → 90")

	s = New(landField("plain", 10, 11, 18, 20, 26, 27))
	advance(t, s, 5)
	combatDetail(t, s, "red", 5, 19, false, "溃退保护", "兵力 100 → 50", "组织度 100 → 0")
}

func TestCombatCalcBarrage(t *testing.T) {
	m := suppliedField()
	m.Units[0].Kind, m.Units[1].At = "artillery", 4
	hit := New(m)
	m.Units[1].At = 6
	miss := New(m)
	for _, s := range []*State{hit, miss} {
		activate(t, s, "barrage", 4)
		advance(t, s, 8)
	}
	if !reflect.DeepEqual(hit.ViewFor("blue"), miss.ViewFor("blue")) {
		t.Fatal("Blind fire disclosed a hidden hit")
	}
	for _, e := range hit.ViewFor("blue").Events {
		if e.Calc != "" {
			t.Fatal("Blind barrage returned a calculation to the gun")
		}
	}
	event := combatDetail(t, hit, "red", 8, 4, false, "受击合计 9", "兵力 100 → 91", "组织度 100 → 98")
	if event.Text != "红军遭受火力打击，损失9点兵力。" || strings.Contains(event.Calc, "炮") {
		t.Fatalf("Unexpected incoming fire report: %+v", event)
	}
	m.Units[1].At = 3
	m.Units = append(m.Units, Unit{ID: "watch", Name: "观察哨", Side: "blue", Kind: "cavalry", At: 2, HP: 100, Supply: 100, Morale: 100})
	s := New(m)
	advance(t, s, 2)
	activate(t, s, "barrage", 3)
	advance(t, s, 8)
	combatDetail(t, s, "red", 10, 3, false, "受击合计 17", "转为压制 8", "兵力 90 → 81", "组织度 95 → 67")
	combatDetail(t, s, "blue", 10, 2, false, "受击合计 14", "转为压制 7", "兵力 88 → 81", "组织度 93 → 70")
}

func TestCombatCalcStorage(t *testing.T) {
	s := New(landField("plain", 18))
	advance(t, s, 5)
	raw, err := json.Marshal(s)
	if err != nil || !strings.Contains(string(raw), `"calc":`) {
		t.Fatalf("Missing stored calculation: %v", err)
	}
	var restored State
	if err := json.Unmarshal(raw, &restored); err != nil {
		t.Fatal(err)
	}
	if err := ValidateState(&restored); err != nil || !reflect.DeepEqual(s.Events, restored.Events) {
		t.Fatalf("Calculation did not survive save and restore: %v", err)
	}
	for _, side := range []string{"blue", "red", "viewer"} {
		if !reflect.DeepEqual(s.ViewFor(side).Events, restored.ViewFor(side).Events) {
			t.Fatalf("Changed report visibility for %s", side)
		}
	}
	impacts := 0
	for i := range restored.Events {
		// 模拟旧档时同时移除后来新增的战果摘要。
		if hit := restored.Events[i].Impact; hit != nil {
			impacts++
			if hit.Before <= hit.After || hit.Remaining > hit.Organization {
				t.Fatal("Incorrect impact summary")
			}
			restored.Events[i].Impact = nil
		}
		restored.Events[i].Calc = ""
	}
	if impacts == 0 {
		t.Fatal("Missing impact summary")
	}
	raw, err = json.Marshal(restored.Events)
	if err != nil || strings.Contains(string(raw), `"calc":`) || ValidateState(&restored) != nil {
		t.Fatal("Legacy events require no calculation")
	}
	at := 19
	for _, event := range []Event{
		{At: &at, Category: eventCombat, Audience: "blue", Calc: "受击", Impact: &Impact{Before: 1, After: 2}},
		{At: &at, Calc: "明细"},
		{At: &at, Audience: "private", Calc: "明细"},
		{Audience: "blue", Calc: "明细"},
		{At: &at, Audience: "red", Calc: "明细\n\n明细"},
		{At: &at, Audience: "red", Calc: "明细\t"},
		{At: &at, Audience: "red", Calc: string([]byte{0xff})},
		{At: &at, Audience: "blue", Calc: strings.Repeat("明细\n", 180) + "明细"},
	} {
		event.Text = "受击"
		restored.Events = []Event{event}
		if ValidateState(&restored) == nil {
			t.Fatal("Invalid combat calculation accepted")
		}
	}
}
