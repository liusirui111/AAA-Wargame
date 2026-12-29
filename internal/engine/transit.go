package engine

import (
	"errors"
	"slices"
)

// 点相邻友军确定方向。用六角轴坐标逐格前进，避免穿过奇偶行时偏向另一条斜线。
func (s *State) passThrough(u *Unit, target int) error {
	known := s.KnownOccupancy(u.Side)
	if !s.passable(target) || s.distance(u.At, target) != 1 || known[target] == 0 || s.Units[known[target]-1].Side != u.Side {
		return errors.New("Select adjacent friendly unit")
	}
	if u.Fighting {
		return errors.New("Use withdrawal")
	}
	startRow, r := u.At/s.Width, target/s.Width
	q := target%s.Width - r/2
	dq, dr := q-(u.At%s.Width-startRow/2), r-startRow
	path := []int{target}
	for {
		q, r = q+dq, r+dr
		x := q + r/2
		if x < 0 || x >= s.Width || r < 0 || r >= s.Height {
			return errors.New("No passage exit")
		}
		at := r*s.Width + x
		n := known[at]
		if !s.passable(at) || n != 0 && s.Units[n-1].Side != u.Side {
			return errors.New("No passage exit")
		}
		path = append(path, at)
		if n == 0 {
			break
		}
	}

	// 只在确认出口后接管。直接提交直线路径，不能让最短耗时寻路绕开玩家指定的友军。
	if u.Stance != "" {
		u.endStance()
		u.setPath(nil)
	}
	u.Waypoints = nil
	s.redirect(u, path)
	s.takeManualControl(u)
	s.refreshObservation()
	return nil
}

// 借道只计算本段，始终由出发格或上一支友军观察下一格，不探查出口以外的敌情。
type marchLeg struct {
	path    []int
	minutes int
}

func (s *State) marchLeg(u *Unit, occupied []int) marchLeg {
	from, minutes := u.At, 0
	for i, at := range u.Path {
		minutes += s.travel(u.Kind, from, at)
		n := occupied[at]
		if n == 0 || s.Units[n-1].Side != u.Side || i+1 == len(u.Path) || u.Routed || u.Stance == "withdraw" {
			return marchLeg{u.Path[:i+1], minutes}
		}
		from = at
	}
	return marchLeg{}
}

func (l marchLeg) paid(progress float64) int {
	return int(progress*float64(l.minutes) + 0.5)
}

func (s *State) haltMarch(u *Unit) {
	u.setPath(nil)
	s.reportAt(u.Side, u.At, "%s前路受阻，停止行军。", u.Name)
}

func (s *State) waitForRelief(front *Unit) bool {
	return s.Cells[front.At].Objective && (front.Fighting || front.Routed || front.Stance == "withdraw" ||
		front.Stance == "" && front.Disruption > 0)
}

// 只在本分钟记录已经走过的时间。存档仍用整段进度，读档后按当时的友军位置还原分钟。
type marchClock struct {
	id  string
	leg marchLeg
}

func (s *State) redirect(u *Unit, path []int) {
	if u.Progress == 0 || len(path) == 0 || path[0] != u.Path[0] {
		u.follow(path)
		return
	}
	occupied := s.occupancy()
	old := s.marchLeg(u, occupied)
	u.follow(path)
	s.rebaseMarch(u, old, occupied)
}

// 改令只沿用公共路段的时间。出口被占时不得按原百分比凭空多走数格。
func (s *State) rebaseMarch(u *Unit, old marchLeg, occupied []int) {
	leg := s.marchLeg(u, occupied)
	if slices.Equal(old.path, leg.path) {
		return
	}
	common := 0
	for common < min(len(old.path), len(leg.path)) && old.path[common] == leg.path[common] {
		common++
	}
	u.Progress = float64(min(old.paid(u.Progress), s.marchTime(u, leg.path[:common]))) / float64(leg.minutes)
}

func (s *State) reconcileMarch(clocks []marchClock) {
	if len(clocks) == 0 {
		return
	}
	occupied := s.occupancy()
	byID := make(map[string]*Unit, len(s.Units))
	for i := range s.Units {
		u := &s.Units[i]
		byID[u.ID] = u
	}
	for _, c := range clocks {
		u := byID[c.id]
		if u == nil || u.Progress == 0 || u.Routed || u.Stance != "" {
			continue
		}
		// 以纵队原有的一小时等待上限比较绕行代价，近旁有便道就走便道。
		// 现在借道无须额外等待，新增占位只对等时或更快的空路让行。
		if len(c.leg.path) == 1 && len(u.Path) > 1 && u.Path[0] == c.leg.path[0] {
			if n := occupied[u.Path[0]]; n != 0 && s.Units[n-1].Side == u.Side {
				path := s.route(u, u.Path[len(u.Path)-1], s.KnownOccupancy(u.Side))
				if len(path) > 0 && path[0] != u.Path[0] && s.marchTime(u, path) <= s.marchTime(u, u.Path) {
					u.follow(path)
					continue
				}
			}
		}
		s.rebaseMarch(u, c.leg, occupied)
	}
}
