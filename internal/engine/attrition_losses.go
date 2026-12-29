package engine

import (
	"encoding/json"
	"errors"
)

func newAttritionLosses() Casualties {
	return Casualties{Blue: CasualtyCount{tracked: true}, Red: CasualtyCount{tracked: true}}
}

// 缺少掉队记录的旧权威状态从此刻开始，已裁剪的阵营视图不得补出对方的统计。
func (s *State) attritionTotals() (Casualties, int) {
	if len(s.Visible) == 0 && s.AttritionLosses == (Casualties{}) {
		return newAttritionLosses(), s.Minute
	}
	return s.AttritionLosses, s.AttritionLossesSince
}

func (s *State) restoreAttrition(raw, since json.RawMessage) error {
	if raw == nil {
		if since != nil {
			return errors.New("Missing attrition losses")
		}
		s.AttritionLosses, s.AttritionLossesSince = s.attritionTotals()
		return nil
	}
	var sides map[string]map[string]*int
	if json.Unmarshal(raw, &sides) != nil || len(sides) == 0 || len(s.Visible) == 0 && len(sides) != 2 {
		return errors.New("Invalid attrition sides")
	}
	for side, row := range sides {
		hp, units := row["hp"], row["units"]
		if side != "blue" && side != "red" || len(row) != 2 || hp == nil || units == nil || *units < 0 || *hp < *units {
			return errors.New("Invalid attrition counts")
		}
		*s.AttritionLosses.forSide(side) = CasualtyCount{HP: *hp, Units: *units, tracked: true}
	}
	// 未另列起点的零账与累计战损同日起算。旧档若连总账也缺失，其起点已设为载入分钟。
	if since == nil && s.AttritionLosses == newAttritionLosses() {
		s.AttritionLossesSince = s.CasualtiesSince
	} else if since != nil && (string(since) == "null" || json.Unmarshal(since, &s.AttritionLossesSince) != nil) {
		return errors.New("Invalid attrition start minute")
	}
	return nil
}

// 被歼只按最后一点兵力的来源归类，扣除掉队后每支其他原因被歼的部队仍至少损失一点兵力。
func (s *State) validAttritionLosses() bool {
	since := s.AttritionLossesSince
	if since < s.CasualtiesSince || since > s.Minute {
		return false
	}
	var combined uint64
	for _, side := range []string{"blue", "red"} {
		count := *s.AttritionLosses.forSide(side)
		if !count.tracked || count.Units < 0 || count.HP < count.Units {
			return false
		}
		fits := func(hp, units int) bool {
			return count.Units <= units && count.HP-count.Units <= hp-units
		}
		total := s.Casualties.forSide(side)
		if !fits(total.HP, total.Units) {
			return false
		}
		// 起算不晚于掉队的分账也必须包含全部掉队。分账总量已由总账校验，求和不会溢出。
		fitsRows := func(rows *[3]CasualtyCount) bool {
			hp, units := 0, 0
			for _, row := range rows {
				hp += row.HP
				units += row.Units
			}
			return fits(hp, units)
		}
		if s.KindLossesSince <= since && !fitsRows(s.KindLosses.forSide(side)) ||
			s.SectorLossesSince <= since && !fitsRows(s.SectorLosses.forSide(side)) {
			return false
		}
		combined += uint64(count.HP)
	}
	// 只统计起点之后的整五分钟。每轮全场至多六十四支部队各掉队一点。
	rounds := s.Minute/5 - since/5
	return combined == 0 || (combined-1)/64 < uint64(rounds)
}
