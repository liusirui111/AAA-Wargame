package engine

import "slices"

// 转向、停军或换段时，原路上多走的分钟不能抵扣新路线。
func (u *Unit) clearChangedCredit(path []int) {
	if u.TransitCredit != 0 && !slices.Equal(u.Path, path) {
		u.TransitCredit = 0
	}
}

// 友军让开使本段变短时，已走的分钟可能超过新落脚点。仅原路径仍在、
// 原段尚在行进且新落脚点空出时暂存差额，不把原地等待折算成行军。
func (s *State) keepTransitCredit(u *Unit, old marchLeg, occupied []int) bool {
	if len(old.path) < 2 || len(u.Path) < len(old.path) || !slices.Equal(u.Path[:len(old.path)], old.path) {
		return false
	}
	leg := s.marchLeg(u, occupied)
	if len(leg.path) >= len(old.path) || occupied[leg.path[len(leg.path)-1]] != 0 {
		return false
	}
	paid := old.paid(u.Progress)
	if paid <= leg.minutes || paid >= old.minutes {
		return false
	}
	u.Progress = 1
	u.TransitCredit = paid - leg.minutes
	return true
}

// 只有满进度的普通行军能存余量。原借道段最多跨过其余所有友军再走一格。
func (s *State) validTransitCredit(u *Unit) bool {
	if u.TransitCredit <= 0 || u.Progress != 1 || u.Routed || u.Stance != "" || u.RegroupUntil != 0 || len(u.Path) < 2 {
		return false
	}
	occupied := s.occupancy()
	leg := s.marchLeg(u, occupied)
	return occupied[leg.path[len(leg.path)-1]] == 0 && u.TransitCredit <= s.Minute-leg.minutes &&
		u.TransitCredit <= s.marchTime(u, u.Path[:min(64, len(u.Path))])-leg.minutes
}

// 逐段结算已走的原路，不在这里额外推进时钟。每次落脚都重新检查视野、
// 交战与同刻占位，遇阻即作废剩余时间，后续途经点不能提前出发。
func (s *State) continueTransit(u *Unit, i, remaining int, occupied []int, claimed map[int]int) marchLeg {
	for remaining > 0 && len(u.Path) > 0 {
		leg := s.marchLeg(u, occupied)
		next := leg.path[len(leg.path)-1]
		if occupied[next] != 0 || claimed[next] != 0 || s.directTarget(u, s.Vision(u.Side)) >= 0 {
			return marchLeg{}
		}
		if remaining < leg.minutes {
			u.Progress = float64(remaining) / float64(leg.minutes)
			return leg
		}
		u.At = next
		claimed[next] = i + 1
		u.follow(u.Path[len(leg.path):])
		u.Supply = max(0, u.Supply-len(leg.path))
		remaining -= leg.minutes
	}
	return marchLeg{}
}
