package engine

import (
	"encoding/json"
	"testing"
)

func TestAttritionIntervalRestore(t *testing.T) {
	// 四列依次为蓝方非致命损失、蓝方最后一点损失、红方非致命损失、红方最后一点损失。
	type losses [4]int
	pair := func(a losses) Casualties {
		return Casualties{
			Blue: CasualtyCount{HP: a[0] + a[1], Units: a[1], tracked: true},
			Red:  CasualtyCount{HP: a[2] + a[3], Units: a[3], tracked: true},
		}
	}
	for _, tc := range []struct {
		name                        string
		since, first, last          int
		total, early, late, dropped losses
		valid                       bool
	}{
		{"no volley", 6, 0, 8, losses{1}, losses{1}, losses{}, losses{1}, false},
		{"after later start", 6, 0, 8, losses{1}, losses{1}, losses{1}, losses{1}, true},
		{"exact boundary included", 4, 0, 5, losses{1}, losses{1}, losses{}, losses{1}, true},
		{"exact start excluded", 5, 0, 9, losses{1}, losses{1}, losses{}, losses{1}, false},
		{"fatal loss missing", 6, 0, 8, losses{1, 1}, losses{1, 1}, losses{1}, losses{0, 1}, false},
		{"nonfatal loss missing", 6, 0, 8, losses{1, 1}, losses{1, 1}, losses{0, 1}, losses{1}, false},
		{"shared limit", 0, 0, 5, losses{32, 0, 32}, losses{32, 0, 32}, losses{}, losses{32, 0, 32}, true},
		{"shared overflow", 0, 0, 5, losses{32, 0, 33}, losses{32, 0, 33}, losses{}, losses{32, 0, 33}, false},
		{"shared split between volleys", 0, 0, 5, losses{32, 0, 33}, losses{32, 0, 33}, losses{0, 0, 1}, losses{32, 0, 33}, true},
		{"no volley between ledgers", 0, 6, 8, losses{1}, losses{1}, losses{}, losses{1}, false},
		{"non attrition between ledgers", 0, 6, 8, losses{2}, losses{1}, losses{}, losses{1}, true},
		{"only non attrition after start", 7, 8, 10, losses{3}, losses{2}, losses{}, losses{}, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			for _, swap := range []bool{false, true} {
				s := New(testBoard())
				s.Minute = 10
				s.Casualties = pair(tc.total)
				s.AttritionLossesSince, s.AttritionLosses = tc.since, pair(tc.dropped)
				s.KindLossesSince, s.SectorLossesSince = tc.first, tc.last
				early, late := pair(tc.early), pair(tc.late)
				s.KindLosses.Blue[0], s.KindLosses.Red[1] = early.Blue, early.Red
				s.SectorLosses.Blue[1], s.SectorLosses.Red[2] = late.Blue, late.Red
				if swap {
					s.KindLossesSince, s.SectorLossesSince = s.SectorLossesSince, s.KindLossesSince
					s.KindLosses, s.SectorLosses = s.SectorLosses, s.KindLosses
				}
				raw := intelJSON(t, s)
				var loaded State
				if err := json.Unmarshal([]byte(raw), &loaded); err != nil {
					t.Fatal(err)
				}
				err := ValidateState(&loaded)
				if tc.valid && err != nil || !tc.valid && (err == nil || err.Error() != "Invalid attrition losses") {
					t.Errorf("Unexpected interval validation: swap=%t, valid=%t, err=%v", swap, tc.valid, err)
				}
				if intelJSON(t, &loaded) != raw {
					t.Fatal("Validation changed saved counts")
				}
			}
		})
	}
}

// 第五和第十五分钟各有一轮可掉队，两段分别记有六十五点战损。
// 中间虽有第十分钟的齐射，却没有任何战损，不能把它的名额借给另外两段。
func TestAttritionIntervalSeparatedRounds(t *testing.T) {
	s := New(testBoard())
	s.Minute = 15
	s.Casualties.Blue.HP, s.Casualties.Red.HP = 65, 65
	s.KindLossesSince, s.SectorLossesSince = 5, 10
	s.KindLosses.Blue[0].HP, s.KindLosses.Red[0].HP = 33, 32
	s.SectorLosses = s.KindLosses
	s.AttritionLosses.Blue.HP, s.AttritionLosses.Red.HP = 64, 64
	if err := ValidateState(s); err != nil {
		t.Fatal(err)
	}
	s.AttritionLosses.Red.HP++
	if err := ValidateState(s); err == nil || err.Error() != "Invalid attrition losses" {
		t.Fatalf("Expected separated rounds to reject excess losses, got %v", err)
	}
	// 把红方一点战损从第一段移到中段后，三个轮次合计足以容纳全部掉队。
	s.KindLosses.Red[0].HP++
	if err := ValidateState(s); err != nil {
		t.Fatal(err)
	}
}
