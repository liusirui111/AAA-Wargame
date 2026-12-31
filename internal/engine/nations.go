package engine

// 旧东线没有国家标记，不能根据城名、坐标或番号推断国别。
func (s *State) NationsEnabled() bool {
	return s.Theater == "east" && s.hasNationMarkers()
}

func (m *Scenario) hasNationMarkers() bool {
	for i := range m.Units {
		if m.Units[i].Nation != "" {
			return true
		}
	}
	for i := range m.Cells {
		if m.Cells[i].Nation != "" {
			return true
		}
	}
	return false
}

func nationSide(nation string) string {
	switch nation {
	case "germany", "austria":
		return "red"
	case "russia":
		return "blue"
	}
	return ""
}

func (m *Scenario) validNations() bool {
	if !m.hasNationMarkers() {
		return true
	}
	if m.Theater != "east" {
		return false
	}
	for _, u := range m.Units {
		if nationSide(u.Nation) != u.Side {
			return false
		}
	}
	for _, c := range m.Cells {
		if c.Nation != "" && (!c.Objective || c.Owner == "" || nationSide(c.Nation) != c.Owner) {
			return false
		}
		if c.Objective && c.Terrain == "town" && c.Owner != "" && c.Nation == "" {
			return false
		}
	}
	return true
}

// 国家账从首分钟与阵营总账同步，不能按现在的驻地或控制权重新分摊。
func (s *State) validNationLosses() bool {
	if !s.NationsEnabled() {
		return s.NationLosses == nil
	}
	if len(s.NationLosses) != 3 {
		return false
	}
	left := s.Casualties
	for nation, loss := range s.NationLosses {
		side := nationSide(nation)
		total := left.forSide(side)
		if side == "" || loss.Units < 0 || loss.HP < loss.Units || loss.HP > total.HP || loss.Units > total.Units {
			return false
		}
		total.HP -= loss.HP
		total.Units -= loss.Units
	}
	return left.Blue.HP == 0 && left.Red.HP == 0 && left.Blue.Units == 0 && left.Red.Units == 0
}
