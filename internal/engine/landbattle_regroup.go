package engine

// 一轮伤亡结算后再统一撤退。先撤销失能的观察哨，避免后处理的部队借用已消失的视野。
func (s *State) startRegroup() {
	for i := range s.Units {
		u := &s.Units[i]
		if u.Routed || u.Disruption != 100 || u.RegroupUntil != 0 {
			continue
		}
		if a := s.unitArmy(u); a != nil {
			a.removeTarget(u.ID)
		}
		// 手动撤退与溃退首格一致时，沿用该格已走过的时间。
		if u.Stance != "withdraw" {
			u.setPath(nil)
		}
		u.endStance()
		u.AutoBarrage = false
		u.Routed = true
		s.reportAt(u.Side, u.At, "%s组织崩溃，退出战斗寻找友方城镇。", u.Name)
	}
}

// 旧版只后撤一格，采用以下判据。
// 只在能拉开与最近目视敌军的距离时后撤。盲射没有暴露敌人时留在原地。
// 现在按己方已知占位和地形寻路，即使看不到炮兵也能沿己方交通线返回。
func (s *State) routeBrokenUnits() {
	known := make(map[string][]int, 2)
	var search routSearch
	for i := range s.Units {
		u := &s.Units[i]
		if !u.Routed {
			continue
		}
		if s.ownsMusterTown(u.Side, u.At) {
			u.setPath(nil)
			u.Routed, u.RoutTo = false, nil
			u.RegroupUntil = s.Minute + 30
			s.reportAt(u.Side, u.At, "%s抵达友方城镇，开始重整。", u.Name)
			continue
		}
		if known[u.Side] == nil {
			known[u.Side] = s.KnownOccupancy(u.Side)
		}
		s.planRout(u, known[u.Side], &search)
	}
}

// 每分钟移动后调用，到期只恢复一次，不改变随后仍在执行的玩家撤退令。
func (s *State) finishRegroup() {
	for i := range s.Units {
		u := &s.Units[i]
		if u.RegroupUntil != 0 && u.RegroupUntil <= s.Minute {
			u.RegroupUntil = 0
			u.Disruption = min(u.Disruption, 40)
			s.reportAt(u.Side, u.At, "%s重整完毕，恢复战斗。", u.Name)
		}
	}
}
