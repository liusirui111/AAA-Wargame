package engine

import "errors"

// 敌军编号与不存在的编号一律返回相同错误。
func (s *State) commanded(side, id string) (*Unit, error) {
	if s.Winner != "" {
		return nil, errors.New("Game over")
	}
	for i := range s.Units {
		u := &s.Units[i]
		if u.Side == side && u.ID == id {
			// 溃兵仍在编制内，保留引用供编制同步，单兵与电脑指令按错误拒绝执行。
			if u.Routed {
				return u, errors.New("Unit routed")
			}
			return u, nil
		}
	}
	return nil, errors.New("Not your unit")
}

func (u *Unit) endStance() {
	u.Stance, u.Until, u.Aim = "", 0, 0
	u.AutoAim = false
}

// 先完整校验，再一起提交路线、姿态、补给和冷却变化。
func (s *State) Tactic(side, unitID, action string, target int) error {
	if unitID == "town" {
		switch action {
		case "recruit":
			return s.Recruit(side, target)
		case "recruit-cavalry":
			return s.recruit(side, target, "cavalry")
		case "recruit-artillery":
			return s.recruit(side, target, "artillery")
		}
	}
	if action == "reinforce" {
		return s.Reinforce(side, unitID, target)
	}
	u, err := s.commanded(side, unitID)
	if err != nil {
		return err
	}
	if action == "appoint" {
		return s.Appoint(side, unitID, target)
	}
	if action == "auto-barrage" {
		if u.Kind != "artillery" {
			return errors.New("Wrong unit kind")
		}
		if target != 0 && target != 1 {
			return errors.New("Invalid target")
		}
		u.setAutoBarrage(target == 1)
		s.refreshObservation()
		return nil
	}
	if u.RegroupUntil > s.Minute && action != "withdraw" {
		return errors.New("Unit regrouping")
	}
	if action == "pass-through" {
		if target >= passageStride {
			return s.distantPassage(u, target)
		}
		return s.passThrough(u, target)
	}
	if action == "waypoint" || action == "undo-waypoint" {
		return s.waypoint(u, action, target)
	}
	if action == "cancel" {
		if target != -1 {
			return errors.New("Invalid target")
		}
		if u.AutoAim {
			u.setAutoBarrage(false)
			s.refreshObservation()
			return nil
		}
		s.takeManualControl(u)
		if u.Stance != "" {
			u.endStance()
			u.setPath(nil)
		}
		s.refreshObservation()
		return nil
	}
	retarget := action == "barrage" && u.AutoAim
	if u.Stance == action && action != "" && !retarget {
		return errors.New("Tactic already active")
	}
	var cost, duration, cooldown, aim int
	var path []int
	var message string
	switch action {
	case "dig":
		if u.Kind != "infantry" {
			return errors.New("Wrong unit kind")
		}
		if target != -1 {
			return errors.New("Invalid target")
		}
		duration, message = 30, "开始构筑工事"
	case "scout":
		if u.Kind != "cavalry" {
			return errors.New("Wrong unit kind")
		}
		if target != -1 {
			return errors.New("Invalid target")
		}
		cost, duration, cooldown, message = 15, 45, 90, "展开侦察"
	case "barrage":
		if u.Kind != "artillery" {
			return errors.New("Wrong unit kind")
		}
		if target < 0 || target >= len(s.Cells) {
			return errors.New("Invalid target")
		}
		if d := s.distance(u.At, target); d < 2 || d > 4 {
			return errors.New("Barrage out of range")
		}
		cost, duration, cooldown, aim, message = barrageCost, barrageDelay, barrageCooldown, target, "准备区域炮击"
		if retarget {
			cost = 0
		}
	case "withdraw":
		if !s.passable(target) || s.distance(u.At, target) != 1 || s.KnownOccupancy(side)[target] != 0 {
			return errors.New("Invalid withdrawal")
		}
		duration, aim, path, message = s.travel(u.Kind, u.At, target), target, []int{target}, "开始撤退"
	default:
		return errors.New("Invalid tactic")
	}
	if cooldown > 0 && u.ReadyAt > s.Minute && !retarget {
		return errors.New("Tactic on cooldown")
	}
	if u.Supply < cost {
		return errors.New("Insufficient supply")
	}
	if cooldown > 0 {
		u.ReadyAt = s.Minute + cooldown
	}
	u.Stance, u.Until, u.Aim = action, s.Minute+duration, aim
	u.AutoAim = false
	if action == "barrage" {
		// 手动指定的落点优先，同阵营已瞄准该格的自动火炮停止准备。
		for i := range s.Units {
			other := &s.Units[i]
			if other.Side == side && other.AutoAim && other.Aim == aim {
				other.endStance()
			}
		}
	}
	u.Supply -= cost
	u.setPath(path)
	u.Progress = 0
	s.takeManualControl(u)
	s.reportAt(side, u.At, "%s%s。", u.Name, message)
	s.refreshObservation()
	return nil
}

func (s *State) refreshObservation() {
	s.contacts()
	s.UpdateIntel()
}

// 炮击和撤退保留姿态至伤害结算结束，避免同一分钟再自动开火。
func (s *State) advanceStances() bool {
	impact := false
	for i := range s.Units {
		u := &s.Units[i]
		if u.Until != s.Minute {
			continue
		}
		switch u.Stance {
		case "dig":
			s.reportAt(u.Side, u.At, "%s完成工事，进入固守。", u.Name)
		case "scout":
			u.endStance()
			s.reportAt(u.Side, u.At, "%s侦察结束。", u.Name)
		case "barrage":
			impact = true
		}
	}
	return impact
}
