package engine

import "errors"

// 地图最多6144格。低13位绑定落脚格，高位为经过格加一，普通格号仍是相邻跨越。
const passageStride = 8192

func (s *State) distantPassage(u *Unit, target int) error {
	via, exit := target/passageStride-1, target%passageStride
	known := s.KnownOccupancy(u.Side)
	fail := errors.New("No passage exit")
	if !s.passable(via) || !s.passable(exit) || s.distance(u.At, via) < 2 || known[via] == 0 || s.Units[known[via]-1].Side != u.Side || known[exit] != 0 {
		return fail
	}
	if u.Fighting {
		return errors.New("Use withdrawal")
	}
	// 指定友军格是强制经过点。直接寻路到出口可能绕过友军。
	path := s.routeTo(u, known, func(i int) bool { return i == via })
	if len(path) < 2 {
		return fail
	}
	tail := s.forwardExit(u, path, known)
	if len(tail) == 0 || tail[len(tail)-1] != exit {
		return fail
	}
	if u.Stance != "" {
		u.endStance()
		u.setPath(nil)
	}
	u.Waypoints = nil
	s.redirect(u, append(path, tail...))
	s.takeManualControl(u)
	s.refreshObservation()
	return nil
}

// 按抵达友军时的方向逐层找后方空格。同层优先直行，再顺、逆时针各偏一格。
func (s *State) forwardExit(u *Unit, path, known []int) []int {
	dirs := [6][2]int{{1, 0}, {0, 1}, {-1, 1}, {-1, 0}, {0, -1}, {1, -1}}
	axial := func(i int) (int, int) { r := i / s.Width; return i%s.Width - r/2, r }
	via := path[len(path)-1]
	q, r := axial(via)
	a, b := axial(path[len(path)-2])
	dir := 0
	for dirs[dir] != [2]int{q - a, r - b} {
		dir++
	}
	seen := map[int]bool{u.At: true}
	for _, i := range path {
		seen[i] = true
	}
	queue := [][]int{{via}}
	for len(queue) > 0 {
		line := queue[0]
		queue = queue[1:]
		x, y := axial(line[len(line)-1])
		for _, k := range []int{dir, (dir + 1) % 6, (dir + 5) % 6} {
			row := y + dirs[k][1]
			col := x + dirs[k][0] + row/2
			if row < 0 || row >= s.Height || col < 0 || col >= s.Width {
				continue
			}
			i := row*s.Width + col
			if seen[i] || !s.passable(i) {
				continue
			}
			seen[i] = true
			next := append(line[:len(line):len(line)], i)
			if known[i] == 0 {
				return next[1:]
			}
			if s.Units[known[i]-1].Side == u.Side {
				queue = append(queue, next)
			}
		}
	}
	return nil
}
