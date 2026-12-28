package engine

// 从己方据点向外搜索，河面和敌军驻扎格阻断补给，友军可以接力通行。
func (s *State) supplyLines() {
	occupied := s.occupancy()
	reached := make([]bool, len(s.Cells))
	queue := make([]int, 0, len(s.Cells))
	for _, side := range []string{"blue", "red"} {
		clear(reached)
		queue = queue[:0]
		visit := func(at int) {
			if reached[at] || !s.passable(at) {
				return
			}
			if n := occupied[at]; n > 0 && s.Units[n-1].Side != side {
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
