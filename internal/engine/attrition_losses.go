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
// 分别记录蓝、红两方的非致命损失和最后一点损失，四类损失不能相互抵扣。
func attritionParts(blue, red CasualtyCount) [4]int {
	return [4]int{blue.HP - blue.Units, blue.Units, red.HP - red.Units, red.Units}
}

func (s *State) validAttritionLosses() bool {
	since := s.AttritionLossesSince
	if since < s.CasualtiesSince || since > s.Minute {
		return false
	}
	for _, count := range []CasualtyCount{s.AttritionLosses.Blue, s.AttritionLosses.Red} {
		if !count.tracked || count.Units < 0 || count.HP < count.Units {
			return false
		}
	}
	// 起算不晚于掉队的分账也必须包含全部掉队。分账总量已由总账校验，求和不会溢出。
	sum := func(rows [3]CasualtyCount) CasualtyCount {
		var total CasualtyCount
		for _, row := range rows {
			total.HP += row.HP
			total.Units += row.Units
		}
		return total
	}
	// 按总账、两份分账的起点和当前分钟切成三段，相邻两账之差就是这段内各类损失的上限。
	points := [4]struct {
		minute int
		parts  [4]int
	}{
		{s.CasualtiesSince, attritionParts(s.Casualties.Blue, s.Casualties.Red)},
		{s.KindLossesSince, attritionParts(sum(s.KindLosses.Blue), sum(s.KindLosses.Red))},
		{s.SectorLossesSince, attritionParts(sum(s.SectorLosses.Blue), sum(s.SectorLosses.Red))},
		{minute: s.Minute},
	}
	if points[1].minute > points[2].minute {
		points[1], points[2] = points[2], points[1]
	}
	// 三段共有八种组合。先扣除组合外最多能容纳的同类损失，余量必须能在组合内的齐射轮次中发生。
	// 同时检查各段和它们的组合，避免双方或不同损失类别重复占用同一轮的名额。
	for mask := 0; mask < 8; mask++ {
		needed := attritionParts(s.AttritionLosses.Blue, s.AttritionLosses.Red)
		rounds := 0
		for i := 0; i < 3; i++ {
			start, end := points[i], points[i+1]
			if mask&(1<<i) != 0 {
				rounds += max(0, end.minute/5-max(since, start.minute)/5)
			} else {
				for k := range needed {
					needed[k] -= start.parts[k] - end.parts[k]
				}
			}
		}
		// 只统计起点之后的整五分钟。每轮全场至多六十四支部队各掉队一点。
		var combined uint64
		for _, n := range needed {
			combined += uint64(max(n, 0))
		}
		if combined > 0 && (combined-1)/64 >= uint64(rounds) {
			return false
		}
	}
	return true
}
