package engine

import "errors"

// 尖顶六角格按行存储，奇数行整体向右偏移半格。
func (m *Scenario) neighbors(at int, visit func(int)) {
	x, y := at%m.Width, at/m.Width
	if x > 0 {
		visit(at - 1)
	}
	if x+1 < m.Width {
		visit(at + 1)
	}
	for _, r := range []int{y - 1, y + 1} {
		if r < 0 || r >= m.Height {
			continue
		}
		left := x - 1 + y%2
		if left >= 0 {
			visit(r*m.Width + left)
		}
		if left+1 < m.Width {
			visit(r*m.Width + left + 1)
		}
	}
}

func abs(v int) int {
	return max(v, -v)
}

func (m *Scenario) distance(a, b int) int {
	ay, by := a/m.Width, b/m.Width
	dq := (a%m.Width - ay/2) - (b%m.Width - by/2)
	dr := ay - by
	return max(abs(dq), abs(dr), abs(dq+dr))
}

func (m *Scenario) passable(i int) bool {
	return i >= 0 && i < len(m.Cells) && m.Cells[i].Terrain != "river"
}

// 按完整跨格时间寻路，避免最短格数和实际最快路线不一致。
func (m *Scenario) travel(kind string, from, to int) int {
	// 平原、连续道路、林地或战壕、丘陵分别计时。马挽野炮在良路上快于步兵。
	plain, road, rough, hill := 24, 16, 36, 48
	switch kind {
	case "cavalry":
		plain, road, rough, hill = 14, 9, 28, 35
	case "artillery":
		plain, road, rough, hill = 30, 12, 60, 75
	}
	next := m.Cells[to]
	if m.Cells[from].Road && next.Road {
		return road
	}
	switch next.Terrain {
	case "hill":
		return hill
	case "forest", "trench":
		return rough
	}
	return plain
}

type waypoint struct {
	at, cost int
}

type frontier []waypoint

func (v waypoint) before(other waypoint) bool {
	if v.cost == other.cost {
		return v.at < other.at
	}
	return v.cost < other.cost
}

// 用具体类型维护小顶堆，避免在大图上为每次节点进出堆分配接口对象。
func (f *frontier) push(v waypoint) {
	q := append(*f, v)
	i := len(q) - 1
	for i > 0 {
		parent := (i - 1) / 2
		if !v.before(q[parent]) {
			break
		}
		q[i] = q[parent]
		i = parent
	}
	q[i] = v
	*f = q
}

func (f *frontier) pop() waypoint {
	q := *f
	first, last := q[0], q[len(q)-1]
	q = q[:len(q)-1]
	*f = q
	if len(q) == 0 {
		return first
	}
	i := 0
	for 2*i+1 < len(q) {
		child := 2*i + 1
		if child+1 < len(q) && q[child+1].before(q[child]) {
			child++
		}
		if !q[child].before(last) {
			break
		}
		q[i] = q[child]
		i = child
	}
	q[i] = last
	return first
}

// 占用表用单位下标加一表示有驻军，零表示空格。
func (m *Scenario) occupancy() []int {
	occupied := make([]int, len(m.Cells))
	for i, u := range m.Units {
		occupied[u.At] = i + 1
	}
	return occupied
}

func (m *Scenario) route(u *Unit, target int, occupied []int) []int {
	if n := occupied[target]; n != 0 && target != u.At && m.Units[n-1].Side == u.Side {
		return nil
	}
	return m.routeTo(u, occupied, func(i int) bool { return i == target })
}

// 玩家命令有唯一终点，电脑可以在一次搜索中选出耗时最短的可达目标。
func (m *Scenario) routeTo(u *Unit, occupied []int, goal func(int) bool) []int {
	cost := make([]int, len(m.Cells))
	prev := make([]int, len(m.Cells))
	q := make(frontier, 1, m.Width+m.Height)
	q[0] = waypoint{u.At, 0}
	for len(q) > 0 {
		v := q.pop()
		if goal(v.at) {
			path := []int{}
			for i := v.at; i != u.At; i = prev[i] {
				path = append(path, i)
			}
			for a, b := 0, len(path)-1; a < b; a, b = a+1, b-1 {
				path[a], path[b] = path[b], path[a]
			}
			return path
		}
		if v.cost != cost[v.at] {
			continue
		}
		m.neighbors(v.at, func(i int) {
			if i == u.At || !m.passable(i) {
				return
			}
			// 同耗时优先空路。无环路径最多经过六十三支友军，借道次数不会盖过一分钟的差距。
			d := v.cost + 64*m.travel(u.Kind, v.at, i)
			if n := occupied[i]; n != 0 {
				if m.Units[n-1].Side == u.Side {
					d++
				} else if !goal(i) {
					return
				}
			}
			if cost[i] == 0 || d < cost[i] {
				cost[i], prev[i] = d, v.at
				q.push(waypoint{i, d})
			}
		})
	}
	return nil
}

func (u *Unit) setPath(path []int) {
	u.Waypoints = nil
	u.follow(path)
}

// 当前一段因行军或绕路变化时，保留玩家排定的后续目的地。
func (u *Unit) follow(path []int) {
	u.clearChangedCredit(path)
	if len(path) == 0 || len(u.Path) == 0 || path[0] != u.Path[0] {
		u.RoutTurned = false
		u.Progress = 0
	}
	u.Path = path
}

// 预览与正式下令共用只读寻路，只使用本方当前可见占位。
func (s *State) orderPath(side, unitID string, target int) (*Unit, []int, error) {
	u, err := s.commanded(side, unitID)
	if err != nil {
		return nil, nil, err
	}
	if u.RegroupUntil > s.Minute {
		return nil, nil, errors.New("Unit regrouping")
	}
	var path []int
	if target != -1 && target != u.At {
		if u.Fighting {
			return nil, nil, errors.New("Use withdrawal")
		}
		if target < 0 || target >= len(s.Cells) {
			return nil, nil, errors.New("Invalid target")
		}
		if !s.passable(target) {
			return nil, nil, errors.New("River crossing requires a bridge")
		}
		occupied := s.KnownOccupancy(side)
		if j := occupied[target]; j > 0 && s.Units[j-1].Side == side {
			return nil, nil, errors.New("Occupied by friendly unit")
		}
		path = s.route(u, target, occupied)
		if path == nil {
			return nil, nil, errors.New("No route")
		}
	}
	return u, path, nil
}

// 只累计整格基础耗时，不抵扣已走进度，也不预测之后的接敌和堵路。
func (s *State) PreviewMarch(side, unitID string, target int) (from int, path []int, minutes int, err error) {
	u, path, err := s.orderPath(side, unitID, target)
	if err != nil {
		return 0, nil, 0, err
	}
	if path == nil {
		path = []int{}
	}
	return u.At, path, s.marchTime(u, path), nil
}

// Order 只接受从服务端会话获得的阵营。新指令无效时保留之前的行军计划。
func (s *State) Order(side, unitID string, target int) error {
	u, path, err := s.orderPath(side, unitID, target)
	if err != nil {
		return err
	}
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
