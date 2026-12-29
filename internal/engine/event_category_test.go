package engine

import (
	"bytes"
	"encoding/json"
	"reflect"
	"slices"
	"testing"
)

func checkReportLocations(t *testing.T, s *State, side, category string, want ...int) {
	t.Helper()
	var got []int
	for _, e := range s.ViewFor(side).Events {
		if e.Category == category {
			if e.Audience != "" || e.At == nil {
				t.Fatalf("Invalid report in %s view: %+v", side, e)
			}
			got = append(got, *e.At)
		}
	}
	if !slices.Equal(got, want) {
		t.Fatalf("Unexpected %s locations for %s: got %v, want %v", category, side, got, want)
	}
}

func TestEventCategoryCombatLoss(t *testing.T) {
	s := New(landField("plain", 18))
	s.Units[0].HP = 1
	s.Minute = 5
	s.battle([]int{-1, 0}, nil)
	// 射手仅收到开火记录，守军收到受击和歼灭两条，即使作战地点相同也不能混发。
	checkReportLocations(t, s, "blue", "combat", 19)
	checkReportLocations(t, s, "red", "combat", 19, 19)
	checkReportLocations(t, s, "viewer", "combat")
	if last := s.Events[len(s.Events)-1]; last.Audience != "red" || last.Text != "红军被歼灭。" || last.Calc != "" {
		t.Fatalf("Unexpected loss report: %+v", last)
	}
}

func TestEventCategoryCaptureAndStorage(t *testing.T) {
	for _, name := range []string{"", "渡口"} {
		m := musterBoard()
		m.Cells[3].Name = name
		s := New(m)
		startMuster(t, s, "blue", 3)
		s.Units[1].At = 3
		s.Step("")
		raw, err := json.Marshal(s)
		if err != nil || !bytes.Contains(raw, []byte(`"category":"objective"`)) || bytes.Count(raw, []byte(`"category":"recruit"`)) != 2 {
			t.Fatalf("Missing capture or recruitment categories: %v", err)
		}
		var restored State
		if err := json.Unmarshal(raw, &restored); err != nil {
			t.Fatal(err)
		}
		if err := ValidateState(&restored); err != nil || !reflect.DeepEqual(s.Events, restored.Events) {
			t.Fatalf("Event history changed on restore: %v", err)
		}
		for _, side := range []string{"blue", "red", "viewer"} {
			checkReportLocations(t, &restored, side, "objective", 3)
		}
		checkReportLocations(t, &restored, "blue", "recruit", 3, 3)
		checkReportLocations(t, &restored, "red", "recruit")
		checkReportLocations(t, &restored, "viewer", "recruit")
	}
}

func TestEventCategoryLegacy(t *testing.T) {
	s := New(musterBoard())
	// 旧档原文与新消息一致，也不能靠文字推测分类或公开旧的私密战报。
	if err := json.Unmarshal([]byte(`[{"minute":0,"audience":"private","at":1,"text":"城镇失守，征兵取消。"}]`), &s.Events); err != nil {
		t.Fatal(err)
	}
	s.reportAt("blue", 1, "城镇失守，征兵取消。")
	s.report("推演开始。")
	if err := ValidateState(s); err != nil {
		t.Fatal(err)
	}
	raw, err := json.Marshal(s.Events)
	if err != nil || bytes.Contains(raw, []byte(`"category"`)) || len(s.ViewFor("blue").Events) != 2 || len(s.ViewFor("red").Events) != 1 {
		t.Fatalf("Unexpected legacy event encoding or visibility: %s, %v", raw, err)
	}
	for _, category := range []string{"unknown", "recruit", "combat"} {
		s.Events[0].Audience, s.Events[0].Category = "", category
		if ValidateState(s) == nil {
			t.Fatalf("Accepted invalid public category %q", category)
		}
	}
}
