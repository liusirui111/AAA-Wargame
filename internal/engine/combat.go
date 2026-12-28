package engine

// 每支部队自动瞄准射程内最近的敌人，同距时优先攻击兵力较少者。
// 遭受远程炮击也标记为交战，但只有拥有射击目标的部队才会停步。
func (s *State) contacts() []int {
	targets := make([]int, len(s.Units))
	vision := map[string][]bool{"blue": s.Vision("blue"), "red": s.Vision("red")}
	for i := range s.Units {
		s.Units[i].Fighting = false
	}
	for i := range s.Units {
		u := &s.Units[i]
		best := s.directTarget(u, vision[u.Side])
		targets[i] = best
		if best >= 0 {
			// 接敌时回到实际占领格列阵，避免未走完的路段让军标叠到对手身上。
			u.Progress = 0
			u.Fighting = true
			if v := &s.Units[best]; vision[v.Side][u.At] {
				v.Fighting = true
			}
		}
	}
	return targets
}

func (s *State) damage(u, v *Unit) int {
	return s.directDamage(u, v, organizationPower(u))
}

func (s *State) directDamage(u, v *Unit, efficiency int) int {
	power := 12
	switch u.Kind {
	case "cavalry":
		power = 10
	case "artillery":
		power = 15
		if s.distance(u.At, v.At) == 1 {
			power = 6
		}
	}
	if u.Stance == "scout" || (u.Stance == "dig" && s.Minute < u.Until) {
		power /= 2
	}
	return s.scaledStrike(power, u, v, efficiency)
}

func (s *State) strike(power int, u, v *Unit) int {
	return s.scaledStrike(power, u, v, organizationPower(u))
}

// 密集火力的超额部分按尚在阵位的兵力折算伤亡，压制仍按全部来火结算。
func casualties(hp, pressure int) int {
	if pressure <= 10 {
		return pressure
	}
	return 10 + ((pressure-10)*hp+99)/100
}

func (s *State) scaledStrike(power int, u, v *Unit, efficiency int) int {
	cover := 100
	switch s.Cells[v.At].Terrain {
	case "forest", "hill":
		cover = 80
	case "town":
		cover = 70
	case "trench":
		cover = 55
	}
	if v.Stance == "dig" && s.Minute >= v.Until {
		cover = cover * 60 / 100
	}
	// 分段缩放避免大整数乘法溢出。兵力、士气、补给各自最多降低一半火力。
	power = power * (100 + u.HP) * (100 + u.Morale) / 400
	// 残兵难以维持完整火力线，兵力越少，额外损失的火力越多。
	if u.HP < 25 {
		power = power * u.HP / 25
	}
	raw := int64(power*(100+u.Supply)*cover) * int64(efficiency) / 100
	return adjustedDamage(int(raw), u, v)
}

func (s *State) battle(targets []int, arrivals map[int]bool) {
	losses := make([]int, len(s.Units))
	direct := make([]int, len(s.Units))
	sources := make([]int, len(s.Units))
	volley := s.Minute%5 == 0
	orders := make([]fireOrder, len(s.Units))
	// 所有攻击都使用本轮开始时的数值，被歼灭的单位本轮仍能还击。
	for i, j := range targets {
		u := &s.Units[i]
		if u.Routed || u.RegroupUntil > s.Minute {
			continue
		}
		if u.Stance == "barrage" && u.Until == s.Minute {
			if u.AutoAim && !s.safeBarrageImpact(u) {
				s.reportAt(u.Side, u.Aim, "%s放弃自动炮击，目标已丢失或友军过近。", u.Name)
				continue
			}
			// 区域炮击只按发射计疲劳，命中与否不会反馈到炮兵状态。
			orders[i].fatigue = 4
			for k := range s.Units {
				v := &s.Units[k]
				switch s.distance(u.Aim, v.At) {
				case 0:
					losses[k] += s.strike(34, u, v)
				case 1:
					losses[k] += s.strike(16, u, v)
				}
			}
			s.reportAt(u.Side, u.Aim, "%s完成区域炮击。", u.Name)
		}
		if !volley || j < 0 {
			continue
		}
		v := &s.Units[j]
		info, order := s.landFire(i, targets)
		orders[i] = order
		loss := s.directDamage(u, v, info.Power)
		// 后撤途中仍承受火力，区域炮击覆盖全格，与常规射击分别累计。
		direct[j] += loss
		sources[j]++
		losses[j] += loss
		from, at := u.At, v.At
		s.addEvent(Event{Minute: s.Minute, Audience: u.Side, From: &from, At: &at, Text: u.Name + "向目视敌军开火。"})
	}
	survivors := s.Units[:0]
	broken := false
	for i, u := range s.Units {
		// 先计军令差额，再扣除常规射击消耗。后勤将领每轮已只消耗一点，不能再减免。
		order := orders[i]
		if order.extraSupply > 0 || u.General != 3 {
			u.Supply = max(0, u.Supply-order.extraSupply)
		}
		u.afterFire(volley && targets[i] >= 0, losses[i] > 0)
		if volley && u.CutOff {
			u.Supply = max(0, u.Supply-1)
		}
		if losses[i] > 0 {
			// 普通交火每轮受击损失两点组织，单轮超过十点伤亡的部分另计冲击。
			// 这里先计入散开隐蔽前的伤亡压力，随后单独折算实际兵员损失。
			order.fatigue += 2 + max(0, losses[i]-10)
			// 桥面狭窄，守军无处疏散，持续受火更容易失去组织。
			if s.Cells[u.At].Terrain == "bridge" {
				order.fatigue += 3
			}
			loss := losses[i]
			// 只有散开的步兵能降低多股直射火力造成的密集伤亡，炮车与骑兵受击面积更大。
			if u.Kind == "infantry" && sources[i] > 1 {
				loss = loss - direct[i] + casualties(u.HP, direct[i])
			}
			// 队列开始混乱后，士兵就地寻找掩护，后续部分火力转为压制。
			// 脱离阵位的人员损失组织度，不计为伤亡，溃退和重整不重复享受减伤。
			if u.Disruption > 0 && !u.Routed && u.RegroupUntil == 0 {
				suppressed := loss / 2
				order.fatigue += 2 * suppressed
				loss -= suppressed
			}
			// 集火首先击溃成建制部队，已经散开的残兵仍会被追击消灭。
			if u.Routed && len(u.Path) > 0 {
				loss = (loss + 3) / 4
			} else if !u.Routed && u.RegroupUntil == 0 && u.HP > 10 && (loss >= 50 || u.HP-loss <= 10) {
				order.fatigue = 100
				loss = min(loss, 50, u.HP-5)
			}
			s.reportAt(u.Side, u.At, "%s遭受火力打击，损失%d点兵力。", u.Name, min(loss, u.HP))
			u.HP -= loss
			u.Morale = max(0, u.Morale-(loss+1)/2)
		} else if u.Routed && len(u.Path) == 0 && !arrivals[i] && volley {
			// 被围且找不到收容城镇的溃兵持续掉队，不能无限拖延战局。
			u.HP--
		}
		if u.HP <= 0 {
			s.reportAt(u.Side, u.At, "%s被歼灭。", u.Name)
			continue
		}
		u.Disruption = min(100, u.Disruption+order.fatigue)
		if u.Disruption == 100 && u.RegroupUntil == 0 && !u.Routed {
			broken = true
		}
		resting := volley && !u.Routed && losses[i] == 0 && !u.Fighting && len(u.Path) == 0 && !arrivals[i] &&
			(u.Stance == "" || u.Stance == "dig" && u.Until <= s.Minute)
		if resting && !u.CutOff {
			recovery := 2
			if c := s.Cells[u.At]; c.Objective && c.Owner == u.Side {
				recovery = 4
			}
			u.Morale = min(100, u.Morale+recovery)
			u.Supply = min(100, u.Supply+recovery)
		}
		if resting && u.RegroupUntil == 0 && u.Disruption < 100 {
			recovery := 6
			if u.CutOff {
				recovery = 2
			}
			u.Disruption = max(0, u.Disruption-recovery)
		}
		if u.Stance == "barrage" && u.Until == s.Minute {
			u.endStance()
		}
		survivors = append(survivors, u)
	}
	casualties := len(survivors) != len(s.Units)
	s.Units = survivors
	if broken {
		s.startRegroup()
	}
	if casualties || broken {
		s.contacts()
	}
}
