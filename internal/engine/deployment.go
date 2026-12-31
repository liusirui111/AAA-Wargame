package engine

import "slices"

// 每轮只保留本阵营已知的占位。分配顺序取己方部队顺序，不受敌军增减和字典遍历影响。
type deployment struct {
	*State
	army    *Army
	line    []int
	known   []int
	taken   []bool
	targets map[string]int
}

func (s *State) deployArmy(a *Army) {
	if s.Winner != "" || a.Paused || (a.Mode != "defend" && a.Mode != "attack") {
		return
	}
	line := a.currentLine()
	d := deployment{
		State: s, army: a, known: s.KnownOccupancy(a.Side),
		taken: make([]bool, len(s.Cells)), targets: make(map[string]int, len(a.Members)),
	}
	for _, at := range line {
		if s.passable(at) {
			d.line = append(d.line, at)
		}
	}
	if len(d.line) == 0 {
		return
	}
	var troops, guns []*Unit
	for i := range s.Units {
		u := &s.Units[i]
		if u.Side != a.Side {
			continue
		}
		if u.Routed || !slices.Contains(a.Members, u.ID) || slices.Contains(a.Manual, u.ID) || u.RegroupUntil > s.Minute {
			d.taken[u.At] = true
			if n := len(u.Path); n > 0 {
				d.taken[u.Path[n-1]] = true
			}
			continue
		}
		u.Waypoints = nil
		if u.Fighting || u.Stance == "withdraw" || u.Stance == "barrage" {
			d.taken[u.At] = true
			if at, ok := a.Targets[u.ID]; ok && s.passable(at) && (at == u.At || len(u.Path) > 0 && u.Path[len(u.Path)-1] == at) {
				d.targets[u.ID] = at
				d.taken[at] = true
			}
			continue
		}
		if u.Kind == "artillery" {
			guns = append(guns, u)
		} else {
			troops = append(troops, u)
		}
	}
	if a.Mode == "defend" {
		d.holdFront(troops)
	} else {
		d.spread(troops)
	}
	if len(guns) > 0 {
		d.support(guns)
	}
	// 等全军分完任务，才知道桥头的友军会离开还是原地驻防。
	d.shortenColumns()
	if len(d.targets) == 0 {
		a.Targets = nil
	} else {
		a.Targets = d.targets
	}
}

// 先保留有效线位。新任务优先突破可见敌占格，再填最大空段，避免全军挤在最近的线头。
func (d *deployment) spread(troops []*Unit) {
	// 兵力不足铺满整条线时，仅在同等覆盖范围内偏好旧位置，减员后才能重新拉开间隔。
	preference := 2000
	if len(troops) < len(d.line) {
		preference = 1
	}
	gaps := make([]int, len(d.line))
	for i := range gaps {
		gaps[i] = len(d.line)
	}
	old := make(map[int]*Unit, len(troops))
	for _, u := range troops {
		if at, ok := d.army.Targets[u.ID]; ok {
			old[at] = u
		}
	}
	for len(troops) > 0 {
		slot, best := -1, -1
		for i, at := range d.line {
			if d.taken[at] || gaps[i] == 0 {
				continue
			}
			score := gaps[i] * 8
			c := d.Cells[at]
			if c.Objective {
				score += 40
				// 一支部队也能依次夺取同阶段的多个据点，不被已拿下的旧阵位拴住。
				if len(d.army.Queue) > 0 && c.Owner != d.army.Side {
					score += 3000
				}
			}
			switch c.Terrain {
			case "trench", "town":
				score += 6
			case "hill", "forest":
				score += 3
			}
			if old[at] != nil && (preference > 1 || gaps[i] < len(d.line)) {
				score += preference
			}
			if (d.army.Mode == "attack" || len(d.army.Queue) > 0) && d.enemy(at) {
				score += 4000
			}
			if score > best {
				slot, best = i, score
			}
		}
		if slot < 0 {
			break
		}
		at := d.line[slot]
		gaps[slot] = 0
		index, cost := -1, 0
		for i, u := range troops {
			// 旧目标已由同军其他部队占据时，优先让现有守军接管该段，避免重复分配。
			if u.At == at {
				index = i
				break
			}
			v := d.distance(u.At, at)
			if old[at] == u && len(u.Path) > 0 && u.Path[len(u.Path)-1] == at {
				v -= 512
			}
			if index < 0 || v < cost {
				index, cost = i, v
			}
		}
		if !d.send(troops[index], at) {
			continue
		}
		troops = slices.Delete(troops, index, index+1)
		for i := range gaps {
			gaps[i] = min(gaps[i], abs(i-slot))
		}
	}
	if len(troops) > 0 {
		d.reserve(troops)
	}
}

func (d *deployment) enemy(at int) bool {
	n := d.known[at]
	return n != 0 && d.Units[n-1].Side != d.army.Side
}

// 同目标沿用路线和跨格进度。移动只能解除普通驻防姿态，不能通过单兵接口触发手动接管。
func (d *deployment) send(u *Unit, at int) bool {
	if d.taken[at] || at != u.At && d.known[at] != 0 && !d.enemy(at) {
		return false
	}
	if u.At == at {
		u.setPath(nil)
		if d.army.Mode == "defend" && u.Kind == "infantry" && u.Stance != "dig" {
			u.Stance, u.Until, u.Aim = "dig", d.Minute+30, 0
			d.reportAt(u.Side, u.At, "%s开始构筑工事。", u.Name)
		}
	} else if n := len(u.Path); n == 0 || u.Path[n-1] != at {
		// 旧版预排规则如下。
		// 密集编队的后排可能被前排完全包围。只为预排路线放行同军可调动成员，
		// 真正出发时仍由逐分钟移动规则检查占位，绝不穿过驻军或叠格。
		// 现与单兵共享寻路。保留友军占位，等时优先空路，借道时沿途各段仍按实际耗时累计。
		path := d.route(u, at, d.known)
		if len(path) == 0 {
			return false
		}
		u.endStance()
		d.redirect(u, path)
	}
	d.taken[at] = true
	d.targets[u.ID] = at
	return true
}

// 行军进度对应下一处能落脚的空格，连穿数格时不能只扣掉第一格的已走时间。
func (d *deployment) remainingMarch(u *Unit) int {
	leg := d.marchLeg(u, d.known)
	return d.marchTime(u, u.Path) - leg.paid(u.Progress) - u.TransitCredit
}

func (s *State) marchTime(u *Unit, path []int) int {
	from, minutes := u.At, 0
	for _, at := range path {
		minutes += s.travel(u.Kind, from, at)
		from = at
	}
	return minutes
}

func (a *Army) marchingMember(u *Unit) bool {
	return !u.Routed && a.Side == u.Side && !a.Paused && a.Mode != "idle" && !u.Fighting &&
		u.Stance == "" && len(u.Path) > 0 && slices.Contains(a.Members, u.ID) && !slices.Contains(a.Manual, u.ID)
}

// 旧版纵队等待规则如下。
// 沿前队的下一格追到队首。遇到互相等候、驻军、接敌或超过一小时的队列就放弃排队。
// 有退路的己方溃兵会继续让行，计入等待时间，但不能向其下达军令。
// 多支前队可以同时腾空各自位置，只计最长的等待时间。
// 留出至少十分钟、且不少于绕行耗时五分之一的收益，才值得等待。
// 现由行军执行器处理落脚格冲突。借道与前队行军可同时进行，不能额外累加前队耗时。
func (d *deployment) shortenColumns() {
	if d.Minute%15 != 0 {
		return
	}
	for i := range d.Units {
		u := &d.Units[i]
		if u.RegroupUntil > d.Minute || !d.army.marchingMember(u) {
			continue
		}
		end := u.Path[len(u.Path)-1]
		// 前队过桥时引擎可能改走很远的另一处渡口。近桥腾空后再评估明显绕远的路线，
		// 只有节省至少三分之一剩余时间才转向，避免在两个相近方案间反复换路。
		old, ok := d.army.Targets[u.ID]
		if !ok || old != end || len(u.Path) <= 2*d.distance(u.At, end)+4 {
			continue
		}
		path := d.route(u, end, d.known)
		if len(path) == 0 || slices.Equal(path, u.Path) {
			continue
		}
		candidate := *u
		d.redirect(&candidate, path)
		if d.remainingMarch(&candidate)*3 <= d.remainingMarch(u)*2 {
			u.Path, u.Progress = candidate.Path, candidate.Progress
			u.TransitCredit = candidate.TransitCredit
		}
	}
}

// 从整条线同时向外扩散，按六角距离逐层寻找预备阵位，河面只参与测距。
func (d *deployment) rings(depth int) ([]int, []int) {
	dist := make([]int, len(d.Cells))
	for i := range dist {
		dist[i] = -1
	}
	queue := slices.Clone(d.line)
	for _, at := range queue {
		dist[at] = 0
	}
	for i := 0; i < len(queue) && dist[queue[i]] < depth; i++ {
		at := queue[i]
		d.neighbors(at, func(next int) {
			if dist[next] < 0 {
				dist[next] = dist[at] + 1
				queue = append(queue, next)
			}
		})
	}
	return queue, dist
}

func (d *deployment) reserve(units []*Unit) {
	queue, dist := d.rings(len(units) + 2)
	for _, u := range units {
		if at, ok := d.army.Targets[u.ID]; ok && d.passable(at) && dist[at] > 0 && d.send(u, at) {
			continue
		}
		d.position(u, queue, dist, 1, nil)
	}
}

// 炮兵停在距目标线两至三格的己方一侧。进攻时以原防线为后方参考。
func (d *deployment) support(guns []*Unit) {
	queue, dist := d.rings(3)
	var contact []int
	for _, at := range d.line {
		if d.enemy(at) {
			contact = append(contact, at)
		}
	}
	for _, u := range guns {
		// 已在指定防线上驻守的火炮不主动后移，避免友军让出通路反而打断原地火力任务。
		if d.army.Mode == "defend" && dist[u.At] == 0 && d.send(u, u.At) {
			continue
		}
		if at, ok := d.army.Targets[u.ID]; ok && d.passable(at) && dist[at] >= 2 && !d.enemy(at) &&
			(len(contact) == 0 || d.nearestLine(at, contact) <= 3) && d.send(u, at) {
			continue
		}
		d.position(u, queue, dist, 2, contact)
	}
}

func (d *deployment) nearestLine(at int, line []int) int {
	best := len(d.Cells)
	for _, cell := range line {
		best = min(best, d.distance(at, cell))
	}
	return best
}

func (d *deployment) position(u *Unit, queue, dist []int, depth int, contact []int) {
	target, best := -1, 0
	for _, at := range queue {
		if dist[at] < depth || !d.passable(at) || d.taken[at] || d.known[at] != 0 && at != u.At {
			continue
		}
		score := d.distance(u.At, at) * 3
		if depth == 1 {
			score += dist[at] * 100
		} else {
			if d.army.Mode == "attack" && len(d.army.Front) > 0 {
				score += d.nearestLine(at, d.army.Front) * 4
			}
			// 线很长时，能直接掩护已发现敌军所在段的阵位优先。
			if len(contact) > 0 && d.nearestLine(at, contact) > 3 {
				score += 1000
			}
		}
		if d.Cells[at].Road {
			score--
		}
		if target < 0 || score < best {
			target, best = at, score
		}
	}
	if target >= 0 && d.send(u, target) {
		return
	}
	// 险隘被占时，按实际行军耗时挑选同一纵深仍能到达的空位。
	if target >= 0 {
		path := d.routeTo(u, d.known, func(at int) bool {
			return dist[at] >= depth && !d.taken[at] && d.known[at] == 0
		})
		if len(path) > 0 {
			u.endStance()
			d.redirect(u, path)
			dst := path[len(path)-1]
			d.targets[u.ID] = dst
			d.taken[dst] = true
			return
		}
	}
	d.send(u, u.At)
}
