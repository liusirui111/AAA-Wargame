package engine

// 从己方据点向外搜索，河面和敌军驻扎格阻断补给，友军可以接力通行。
func (s *State) supplyLines() {
	occupied := s.occupancy()
	reached := make([]bool, len(s.Cells))
	pressure := make([]uint8, len(s.Cells))
	queue := make([]int, 0, len(s.Cells))
	for _, side := range []string{"blue", "red"} {
		clear(reached)
		clear(pressure)
		// 每支敌军只影响相邻六格。夹击位置只用于本轮搜索，不写入战报或阵营视图。
		for i := range s.Units {
			if u := &s.Units[i]; u.Side != side {
				s.neighbors(u.At, func(at int) { pressure[at]++ })
			}
		}
		queue = queue[:0]
		visit := func(at int) {
			if reached[at] || !s.passable(at) {
				return
			}
			if n := occupied[at]; n != 0 {
				if s.Units[n-1].Side != side {
					return
				}
			} else if pressure[at] >= 2 && s.Cells[at].Owner != side {
				// 无人守卫的空格受两支敌军夹击时断路，己方驻军与受控据点仍能接力。
				return
			}
			queue = append(queue, at)
			reached[at] = true
		}
		for at, c := range s.Cells {
			if c.Objective && c.Owner == side {
				visit(at)
			}
		}
		for i := 0; i < len(queue); i++ {
			s.neighbors(queue[i], visit)
		}
		for i := range s.Units {
			u := &s.Units[i]
			if u.Side == side {
				u.CutOff = !reached[u.At]
			}
		}
	}
}
