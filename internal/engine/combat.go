package engine

import "fmt"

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
			u.TransitCredit = 0
			u.Fighting = true
			if v := &s.Units[best]; vision[v.Side][u.At] {
				v.Fighting = true
			}
		}
	}
	return targets
}

func (s *State) damage(u, v *Unit) int {
	return s.directShot(u, v, organizationPower(u)).hit
}

type shotResult struct {
	base, power, terrain, hit int
	// 保留地形与敌方私有防护生效前的分子，展示时不从实际伤害反推敌情。
	strength int64
	defense  int64
}

func (s *State) directShot(u, v *Unit, efficiency int) shotResult {
	power := 12
	switch u.Kind {
	case "cavalry":
		power = 10
	case "artillery":
		power = 5
		if s.distance(u.At, v.At) == 1 {
			power = 2
		}
	}
	base := power
	if u.Stance == "scout" || (u.Stance == "dig" && s.Minute < u.Until) {
		power /= 2
	}
	shot := s.scaledStrike(power, u, v, efficiency)
	shot.base = base
	return shot
}

func (s *State) strike(power int, u, v *Unit) int {
	return s.scaledStrike(power, u, v, organizationPower(u)).hit
}

const (
	barrageCenterPower = 11
	barrageRingPower   = 5
)

func (s *State) reportBarrage(u *Unit) {
	from, at := u.At, u.Aim
	event := Event{Minute: s.Minute, Audience: u.Side, Category: eventCombat, At: &at, Text: u.Name + "完成区域炮击。"}
	// 自动炮击已在开火前复核视野。手动炮击按此刻的落点视野判定，不沿用瞄准时的情报。
	if u.AutoAim || s.Vision(u.Side)[at] {
		// 始终按空格试算，只取中心地形，不读取覆盖范围内的驻军、工事或伤亡。
		efficiency := organizationPower(u)
		center := s.scaledStrike(barrageCenterPower, u, &Unit{At: at}, efficiency)
		event.From = &from
		event.UnitID = u.ID
		event.Calc = fmt.Sprintf("区域炮击，中心基础 %d，邻格基础 %d\n%s\n组织效率 %d%%，%s，中心地形 ×%d%%\n中心原始火力 %d，邻格按各自地形折算，不代表实际伤亡",
			barrageCenterPower, barrageRingPower, firingFactors(u), efficiency, veteranFactors(u), center.terrain, center.hit)
	}
	s.addEvent(event)
}

// 密集火力的超额部分按尚在阵位的兵力折算伤亡，压制仍按全部来火结算。
func casualties(hp, pressure int) int {
	if pressure <= 10 {
		return pressure
	}
	return 10 + ((pressure-10)*hp+99)/100
}

func (s *State) scaledStrike(power int, u, v *Unit, efficiency int) shotResult {
	cover := 100
	switch s.Cells[v.At].Terrain {
	case "forest", "hill":
		cover = 80
	case "town":
		cover = 70
	case "trench":
		cover = 55
	}
	shot := shotResult{power: power, terrain: cover}
	if v.Stance == "dig" && s.Minute >= v.Until {
		cover = cover * 60 / 100
	}
	// 分段缩放避免大整数乘法溢出。兵力、士气、补给各自最多降低一半火力。
	power = power * (100 + u.HP) * (100 + u.Morale) / 400
	// 残兵难以维持完整火力线，兵力越少，额外损失的火力越多。
	if u.HP < 25 {
		power = power * u.HP / 25
	}
	shot.strength = int64(power*(100+u.Supply)) * int64(efficiency)
	shot.hit, shot.defense = adjustedDamage(int(shot.strength*int64(cover)/100), u, v)
	return shot
}

func firingFactors(u *Unit) string {
	line := fmt.Sprintf("兵力 ×%d/200，士气 ×%d/200，补给 ×%d/200", 100+u.HP, 100+u.Morale, 100+u.Supply)
	if u.HP < 25 {
		line += fmt.Sprintf("，残部再乘 %d/25", u.HP)
	}
	return line
}

func veteranFactors(u *Unit) string {
	attack := 100
	if u.General == 1 {
		attack = 115
	}
	return fmt.Sprintf("经验加成 +%d%%，将领 ×%d%%", u.XP/25*5, attack)
}

// 只披露射手自身和公开地形。用无私有防护的目标计算原始火力，避免泄露敌方将领和工事。
func (shot shotResult) calculation(u *Unit, info BattleInfo, order fireOrder) string {
	raw, _ := adjustedDamage(int(shot.strength*int64(shot.terrain)/100), u, &Unit{})
	tactics := ""
	if info.Flank {
		tactics += "，夹击 +20%"
	}
	if info.Combined {
		tactics += "，步炮协同 +15%"
	}
	if info.Supporting {
		tactics += "，超宽支援 ×45%"
	}
	line := fmt.Sprintf("直射基础 %d，姿态修正后 %d\n%s", shot.base, shot.power, firingFactors(u))
	return line + fmt.Sprintf("\n正面宽度 %d%s\n军令 ×%d%%，组织效率 ×%d%%，综合射击效率 %d%%\n%s，地形 ×%d%%\n命中原始火力 %d，未计敌方工事、防御将领与伤亡折减",
		info.Width, tactics, order.power, organizationPower(u), info.Power, veteranFactors(u), shot.terrain, raw)
}

// 受击报告不记录来火方向、射手或每一笔火力，避免从合计反查视野外的部署。
type hitReport struct {
	total, dispersed, suppressed int
	firing, shock, bridge        int
	collapse, friendlyBarrage    bool
	defense                      int64
}

func (r hitReport) calculation(u *Unit, loss, fatigue int) string {
	line := fmt.Sprintf("受击合计 %d，密集火力减伤 %d\n转为压制 %d，额外损失组织度 %d", r.total, r.dispersed, r.suppressed, 2*r.suppressed)
	// 系数在逐次取整前作用，不能把它换算为最终少损失的兵力或拆出敌军火力。
	if r.defense < 100 {
		line += fmt.Sprintf("\n本部防御指挥官使所受火力 ×%d%%（已计入合计，逐次取整，每次最低 1 点）", r.defense)
	}
	if r.friendlyBarrage {
		line += "\n受到己方炮击波及，实际损失按本轮合计结算"
	}
	if r.collapse {
		line += "\n触发溃退保护，组织度耗尽，限制本轮伤亡"
	} else if u.Routed && len(u.Path) > 0 {
		line += "\n撤离途中伤亡按四分之一向上取整"
	}
	line += fmt.Sprintf("\n兵力 %d → %d，实际损失 %d", u.HP, u.HP-loss, loss)
	if u.HP == loss {
		return line + "\n部队被歼灭，停止结算组织度"
	}
	return line + fmt.Sprintf("\n开火消耗 %d，受击冲击 %d，桥面额外消耗 %d\n组织度 %d → %d", r.firing, r.shock, r.bridge,
		100-u.Disruption, max(0, 100-u.Disruption-fatigue))
}

func (s *State) battle(targets []int, arrivals map[int]bool) {
	losses := make([]int, len(s.Units))
	// 同一受击方在本轮内使用同一防御系数。直射和区域炮击分别取自实际命中，混合时只报告一次。
	defenses := make([]int64, len(s.Units))
	friendlyBarrage := make([]bool, len(s.Units))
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
				var power int
				switch s.distance(u.Aim, v.At) {
				case 0:
					power = barrageCenterPower
				case 1:
					power = barrageRingPower
				default:
					continue
				}
				shot := s.scaledStrike(power, u, v, organizationPower(u))
				defenses[k] = shot.defense
				losses[k] += shot.hit
				// 只记录本轮己方炮击是否贡献了火力，不拆分合并结算后的伤亡。
				if shot.hit > 0 && u.Side == v.Side {
					friendlyBarrage[k] = true
				}
			}
			s.reportBarrage(u)
		}
		if !volley || j < 0 {
			continue
		}
		v := &s.Units[j]
		info, order := s.landFire(i, targets)
		orders[i] = order
		shot := s.directShot(u, v, info.Power)
		// 后撤途中仍承受火力，区域炮击覆盖全格，与常规射击分别累计。
		defenses[j] = shot.defense
		direct[j] += shot.hit
		sources[j]++
		losses[j] += shot.hit
		from, at := u.At, v.At
		s.addEvent(Event{Minute: s.Minute, Audience: u.Side, Category: eventCombat, UnitID: u.ID, From: &from, At: &at, Text: u.Name + "向目视敌军开火。", Calc: shot.calculation(u, info, order)})
	}
	survivors := s.Units[:0]
	broken := false
	for i, u := range s.Units {
		beforeHP := u.HP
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
			report := hitReport{
				total: losses[i], firing: order.fatigue, shock: 2 + max(0, losses[i]-10),
				friendlyBarrage: friendlyBarrage[i], defense: defenses[i],
			}
			order.fatigue += report.shock
			// 桥面狭窄，守军无处疏散，持续受火更容易失去组织。
			if s.Cells[u.At].Terrain == "bridge" {
				report.bridge = 3
				order.fatigue += report.bridge
			}
			loss := losses[i]
			// 只有散开的步兵能降低多股直射火力造成的密集伤亡，炮车与骑兵受击面积更大。
			if u.Kind == "infantry" && sources[i] > 1 {
				report.dispersed = direct[i] - casualties(u.HP, direct[i])
				loss -= report.dispersed
			}
			// 队列开始混乱后，士兵就地寻找掩护，后续部分火力转为压制。
			// 脱离阵位的人员损失组织度，不计为伤亡，溃退和重整不重复享受减伤。
			if u.Disruption > 0 && !u.Routed && u.RegroupUntil == 0 {
				report.suppressed = loss / 2
				order.fatigue += 2 * report.suppressed
				loss -= report.suppressed
			}
			// 集火首先击溃成建制部队，已经散开的残兵仍会被追击消灭。
			if u.Routed && len(u.Path) > 0 {
				loss = (loss + 3) / 4
			} else if !u.Routed && u.RegroupUntil == 0 && u.HP > 10 && (loss >= 50 || u.HP-loss <= 10) {
				report.collapse = true
				order.fatigue = 100
				loss = min(loss, 50, u.HP-5)
			}
			at, actual := u.At, min(loss, u.HP)
			s.addEvent(Event{Minute: s.Minute, Audience: u.Side, Category: eventCombat, UnitID: u.ID, At: &at,
				Text: fmt.Sprintf("%s遭受火力打击，损失%d点兵力。", u.Name, actual),
				Impact: &Impact{Before: u.HP, After: u.HP - actual, Organization: 100 - u.Disruption,
					Remaining: max(0, 100-u.Disruption-order.fatigue), Friendly: report.friendlyBarrage},
				Calc: report.calculation(&u, actual, order.fatigue)})
			u.HP -= loss
			u.Morale = max(0, u.Morale-(loss+1)/2)
		} else if u.Routed && len(u.Path) == 0 && !arrivals[i] && volley {
			// 被围且找不到收容城镇的溃兵持续掉队，不能无限拖延战局。
			s.AttritionLosses.forSide(u.Side).addLoss(1, u.HP == 1)
			u.HP--
		}
		// 统一计入直接杀伤、友伤和溃退掉队，过量伤害只扣剩余兵力，补员不会冲销历史战损。
		if u.HP < beforeHP {
			actual := beforeHP - max(0, u.HP)
			s.Casualties.forSide(u.Side).addLoss(actual, u.HP <= 0)
			if u.Nation != "" {
				loss := s.NationLosses[u.Nation]
				loss.addLoss(actual, u.HP <= 0)
				s.NationLosses[u.Nation] = loss
			}
			s.KindLosses.forSide(u.Side)[lossKind(u.Kind)].addLoss(actual, u.HP <= 0)
			s.SectorLosses.forSide(u.Side)[s.lossSector(u.At)].addLoss(actual, u.HP <= 0)
		}
		if u.HP <= 0 {
			s.reportCategoryAt(u.Side, u.At, eventCombat, "%s被歼灭。", u.Name)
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
