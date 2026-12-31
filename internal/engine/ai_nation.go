package engine

// 盟军参与占位与侦察，只有本国部队和城市进入电脑的命令候选。
func (s *State) PlanNation(nation string) {
	side := nationSide(nation)
	if side == "" || s.Winner != "" || !s.NationsEnabled() {
		return
	}
	orders := nationalOrders(s.ViewFor(side), side, nation)
	if side == "red" {
		// 德奥共享阵营上限，电脑只用一个将领席和一条训练队列，给盟国留下选择。
		officer, training := false, false
		for _, u := range s.Units {
			if u.Nation == nation && u.General != 0 {
				officer = true
			}
		}
		for _, m := range s.Musters {
			if m.Nation == nation && m.Until != 0 {
				training = true
			}
		}
		kept := orders[:0]
		for _, o := range orders {
			switch o.action {
			case "appoint":
				if officer {
					continue
				}
				officer = true
			case "recruit":
				if training {
					continue
				}
				training = true
			}
			kept = append(kept, o)
		}
		orders = kept
	}
	s.applyAIOrders(side, orders)
}
