package engine

import "slices"

func (s *State) directRange(u *Unit) int {
	if u.Routed || u.RegroupUntil != 0 || u.Stance == "withdraw" || u.Stance == "barrage" {
		return 0
	}
	if u.Kind == "artillery" {
		return 3
	}
	return 1
}

// 集火令只指定眼下的格子，不锁定敌军身份，也不改变行军路线或接管手操单位。
func (s *State) canFocus(a *Army, at int, visible []bool) bool {
	if at < 0 || at >= len(visible) || !visible[at] {
		return false
	}
	seen, ready := false, false
	for i := range s.Units {
		u := &s.Units[i]
		if u.Side != a.Side {
			if u.At == at {
				seen = true
			}
		} else if !ready && slices.Contains(a.Members, u.ID) && !slices.Contains(a.Manual, u.ID) {
			ready = s.distance(u.At, at) <= s.directRange(u)
		}
		if seen && ready {
			return true
		}
	}
	return false
}

// 选敌只使用本方可见的兵力档位。同档时步骑从小格号开始，炮兵从大格号开始，
// 避免默认把步炮全部压向同侧，也不依赖剧本数组中敌军的顺序。
func (s *State) directTarget(u *Unit, visible []bool) int {
	reach := s.directRange(u)
	if reach == 0 {
		return -1
	}
	best, limit, priority := -1, reach, -1
	if a := s.unitArmy(u); a != nil && a.FireAt != nil && !slices.Contains(a.Manual, u.ID) {
		priority = *a.FireAt
	}
	for j := range s.Units {
		v := &s.Units[j]
		if v.Side == u.Side || !visible[v.At] {
			continue
		}
		d := s.distance(u.At, v.At)
		if v.At == priority && d <= reach {
			return j
		}
		if d > limit {
			continue
		}
		if best >= 0 && d == limit {
			prev := &s.Units[best]
			band, old := (v.HP+24)/25, (prev.HP+24)/25
			preferred := v.At < prev.At
			if u.Kind == "artillery" {
				preferred = v.At > prev.At
			}
			if band > old || band == old && !preferred {
				continue
			}
		}
		best, limit = j, d
	}
	return best
}

func frontage(terrain string) int {
	switch terrain {
	case "bridge":
		return 1
	case "town", "forest", "trench", "hill":
		return 2
	default:
		return 3
	}
}

func organizationPower(u *Unit) int {
	return 100 - max(0, u.Disruption-50)
}

type fireOrder struct {
	power, fatigue, extraSupply int
}

func (s *State) fireOrder(u *Unit) fireOrder {
	if a := s.unitArmy(u); a != nil {
		switch a.Doctrine {
		case "assault":
			return fireOrder{120, 6, 2}
		case "careful":
			return fireOrder{85, 1, -1}
		}
	}
	return fireOrder{100, 3, 0}
}

// 以同一目标为正面，按剩余兵力减混乱度优先投入还能战斗的步骑，炮火单独计算。
// 两个相邻来袭格只算同向进攻。夹击要求这两个近战攻击格彼此至少相隔两格。
func (s *State) landFire(i int, targets []int) (BattleInfo, fireOrder) {
	u := &s.Units[i]
	at := s.Units[targets[i]].At
	info := BattleInfo{UnitID: u.ID, At: at, Width: frontage(s.Cells[at].Terrain)}
	order := s.fireOrder(u)
	gun := u.Kind == "artillery"
	ahead := 0
	for k, target := range targets {
		if k == i || target != targets[i] {
			continue
		}
		other := &s.Units[k]
		if gun != (other.Kind == "artillery") {
			info.Combined = true
		} else if !gun {
			if s.distance(u.At, other.At) > 1 {
				info.Flank = true
			}
			diff := (other.HP - other.Disruption) - (u.HP - u.Disruption)
			if diff > 0 || diff == 0 && other.At < u.At {
				ahead++
			}
		}
	}
	info.Supporting = ahead >= info.Width
	// 火力效率仅描述战术修正。兵种、兵力、补给、经验和目标防护仍在伤害公式内计算。
	bonus := 100
	if info.Flank {
		bonus += 20
	}
	if info.Combined {
		bonus += 15
	}
	width := 100
	if info.Supporting {
		width = 45
	}
	info.Power = (bonus*width*order.power*organizationPower(u) + 500_000) / 1_000_000
	return info, order
}

// BattleReadout 不调用会清空行军进度的接敌更新，只为本方重算目视直射。
func (s *State) BattleReadout(side string) []BattleInfo {
	if s.Winner != "" || side != "blue" && side != "red" {
		return nil
	}
	visible := s.Vision(side)
	targets := make([]int, len(s.Units))
	for i := range s.Units {
		u := &s.Units[i]
		targets[i] = -1
		if u.Side == side {
			targets[i] = s.directTarget(u, visible)
		}
	}
	var result []BattleInfo
	for i, j := range targets {
		if j >= 0 {
			info, _ := s.landFire(i, targets)
			result = append(result, info)
		}
	}
	return result
}
