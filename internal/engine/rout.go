package engine

import "slices"

// 同一分钟的搜索复用数组，每次只访问本方当前已知占位。
type routSearch struct {
	cost, prev []int
	queue      frontier
}

// 从当前位置重新比较所有可达空城。只有继续原来首格的路线才抵扣已走时间。
func (s *State) fastestRout(u *Unit, known []int, r *routSearch, keepFirst bool) []int {
	if r.cost == nil {
		r.cost = make([]int, len(s.Cells))
		r.prev = make([]int, len(s.Cells))
		r.queue = make(frontier, 0, s.Width+s.Height)
	} else {
		clear(r.cost)
		r.queue = r.queue[:0]
	}
	r.queue.push(waypoint{u.At, 0})
	for len(r.queue) > 0 {
		v := r.queue.pop()
		if v.cost != r.cost[v.at] {
			continue
		}
		if s.ownsMusterTown(u.Side, v.at) {
			var path []int
			for at := v.at; at != u.At; at = r.prev[at] {
				path = append(path, at)
			}
			slices.Reverse(path)
			return path
		}
		s.neighbors(v.at, func(next int) {
			if keepFirst && v.at == u.At && next != u.Path[0] {
				return
			}
			if known[next] != 0 || !s.passable(next) {
				return
			}
			step := s.travel(u.Kind, v.at, next)
			if v.at == u.At && len(u.Path) > 0 && next == u.Path[0] {
				step = max(1, step-int(u.Progress*float64(step)+0.5))
			}
			cost := v.cost + step
			if r.cost[next] == 0 || cost < r.cost[next] {
				r.cost[next], r.prev[next] = cost, v.at
				r.queue.push(waypoint{next, cost})
			}
		})
	}
	return nil
}

// 优先保持可行路线，遇到占位或失城立即改道。按实际行军时间选择最近可达空城。
// 未设防的桥头等据点允许通行，经过时不改变控制权。
func (s *State) planRout(u *Unit, known []int, r *routSearch) {
	var path []int
	for at := range s.Cells {
		if known[at] == 0 && s.ownsMusterTown(u.Side, at) {
			// 首次转向仍按全局最短时间计算。已在同格换向且重新行军时，优先完成本段，远端遇阻可即时改走其他后续格。
			// 失城、城镇或首格被占、沿本段已无法到城时，立即从当前位置重新选择方向。
			if u.RoutTurned && u.Progress > 0 && s.ownsMusterTown(u.Side, *u.RoutTo) && known[*u.RoutTo] == 0 && known[u.Path[0]] == 0 {
				path = s.fastestRout(u, known, r, true)
			}
			if len(path) == 0 {
				path = s.fastestRout(u, known, r, false)
			}
			break
		}
	}
	if u.RoutTo != nil && len(path) > 0 && s.ownsMusterTown(u.Side, *u.RoutTo) {
		if slices.Equal(path, u.Path) {
			return
		}
		// 同耗时的另一个城镇可能因格号更小先出队。旧路线仍可走时保持
		// 当前方向，只有确实更快的可达路线才值得放弃已走的路段。
		left := s.marchTime(u, u.Path)
		step := s.travel(u.Kind, u.At, u.Path[0])
		left -= min(step-1, int(u.Progress*float64(step)+0.5))
		if left <= r.cost[path[len(path)-1]] && !slices.ContainsFunc(u.Path, func(at int) bool { return known[at] != 0 }) {
			return
		}
	}
	turn := u.RoutTo != nil && u.Progress > 0 && len(path) > 0 && path[0] != u.Path[0]
	u.setPath(path)
	if turn {
		u.RoutTurned = true
	}
	u.RoutTo = nil
	if len(path) > 0 {
		at := path[len(path)-1]
		u.RoutTo = &at
	}
}

// 路线只在可达友方城镇结束，格号零有效。无目标表示被围或正在等待城镇腾空。
func (s *State) validRout(u Unit) bool {
	if u.RoutTurned && (!u.Routed || u.RoutTo == nil) {
		return false
	}
	if !u.Routed {
		return u.RoutTo == nil && (u.Disruption < 100 || u.RegroupUntil != 0)
	}
	if u.Disruption != 100 || u.RegroupUntil != 0 || u.Stance != "" || u.AutoBarrage ||
		len(u.Waypoints) > 0 || s.ownsMusterTown(u.Side, u.At) {
		return false
	}
	if u.RoutTo == nil {
		return len(u.Path) == 0
	}
	if len(u.Path) == 0 || u.Path[len(u.Path)-1] != *u.RoutTo || !s.ownsMusterTown(u.Side, *u.RoutTo) {
		return false
	}
	for _, other := range s.Units {
		if other.At == *u.RoutTo {
			return false
		}
	}
	return true
}