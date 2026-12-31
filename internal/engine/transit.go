package engine

import (
	"errors"
	"fmt"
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
	s.stopMarch(u, "前路受阻，停止行军。")
}

// 只统计清空时仍在队列里的后续站点，当前受阻的目的地不计入取消数。
func (s *State) stopMarch(u *Unit, reason string) {
	queued := len(u.Waypoints)
	u.setPath(nil)
	at, text := u.At, u.Name+reason
	if queued > 0 {
		text += fmt.Sprintf("已取消后续%d站。", queued)
	}
	s.addEvent(Event{Minute: s.Minute, Audience: u.Side, Category: eventMarchStop, UnitID: u.ID, At: &at, Text: text})
}

func (s *State) waitForRelief(front *Unit) bool {
	return s.Cells[front.At].Objective && (front.Fighting || front.Routed || front.Stance == "withdraw" ||
		front.Stance == "" && len(front.Path) == 0 && front.Disruption > 0)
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
	// 延长原路线时保留已经走过的部分，转弯后的新路段从零开始。
	credit := 0
	if u.TransitCredit > 0 {
		common := 0
		for common < min(len(u.Path), len(path)) && u.Path[common] == path[common] {
			common++
		}
		credit = min(u.TransitCredit, max(0, s.marchTime(u, path[:common])-old.minutes))
	}
	u.follow(path)
	s.rebaseMarch(u, old, occupied)
	u.TransitCredit = credit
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
		if !s.keepTransitCredit(u, c.leg, occupied) {
			s.rebaseMarch(u, c.leg, occupied)
		}
	}
}

// 只等确实能让开的前队。沿着连续友军检查第一个落脚格，识别队尾再次指向队首的闭环。
func (s *State) passingAlly(i int, targets []int) bool {
	// 远程受击也会标记交战，只有自己正在瞄准敌人才停步。与本分钟的移动判定保持一致。
	front := &s.Units[i]
	if targets[i] >= 0 || front.Routed || front.Stance != "" {
		return false
	}
	if len(front.Path) == 0 {
		return len(front.Waypoints) > 0
	}
	known := s.KnownOccupancy(front.Side)
	var seen uint64
	for {
		leg := s.marchLeg(front, known)
		n := known[leg.path[len(leg.path)-1]]
		if n == 0 {
			return true
		}
		bit := uint64(1) << (n - 1)
		if seen&bit != 0 {
			return false
		}
		seen |= bit
		next := &s.Units[n-1]
		if next.Side != front.Side || targets[n-1] >= 0 || next.Routed || next.Stance != "" {
			return false
		}
		if len(next.Path) == 0 {
			return len(next.Waypoints) > 0
		}
		front = next
	}
}

// 两队互为终点时，让一队经相邻空格换防。沿用普通跨格计时，不能同刻交换占位。
func (s *State) giveWay(order, occupied, targets []int) {
	for _, i := range order {
		u := &s.Units[i]
		if len(u.Path) != 1 || u.Stance != "" || u.Routed {
			continue
		}
		dst := u.Path[0]
		n := occupied[dst]
		if n == 0 {
			continue
		}
		v := &s.Units[n-1]
		if v.Side != u.Side || targets[n-1] >= 0 || v.Stance != "" || v.Routed || len(v.Path) != 1 || v.Path[0] != u.At {
			continue
		}
		// 两格共同的邻格在双方视野中。避开非己方据点，不用绕路指令代替玩家夺点。
		via, cost := -1, 0
		s.neighbors(u.At, func(at int) {
			if occupied[at] != 0 || s.distance(at, dst) != 1 || !s.passable(at) || s.Cells[at].Objective && s.Cells[at].Owner != u.Side {
				return
			}
			t := s.travel(u.Kind, u.At, at) + s.travel(u.Kind, at, dst)
			if via < 0 || t < cost {
				via, cost = at, t
			}
		})
		if via >= 0 {
			u.follow([]int{via, dst})
		}
	}
}
