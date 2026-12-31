package engine

// 第一版的空闲部队分工原则：
// 只给空闲部队分派任务，先分头争夺据点，其余部队向最近的可达敌军推进。
// 现在用同一时刻的阵营快照拟定整批命令，不读取全局交战目标，也不用命令回执试探敌情。
func (s *State) plan(side string, targets []int) {
	if s.Winner != "" {
		return
	}
	s.applyAIOrders(side, aiOrders(s.ViewFor(side), side))
}

func (s *State) applyAIOrders(side string, orders []aiOrder) {
	for _, order := range orders {
		switch order.action {
		case "move":
			_ = s.Order(side, order.id, order.at)
		case "appoint":
			_ = s.Appoint(side, order.id, order.at)
		case "recruit":
			_ = s.Recruit(side, order.at)
		default:
			_ = s.Tactic(side, order.id, order.action, order.at)
		}
	}
}

type aiOrder struct {
	id, action string
	at         int
}

type aiPlan struct {
	*State
	side       string
	occupied   []int
	reserved   []bool
	home, away []int
	enemies    []Unit
	orders     []aiOrder
}

func newAIPlan(view *State, side string) (aiPlan, []Unit) {
	return planForce(view, side, "")
}

func planForce(view *State, side, nation string) (aiPlan, []Unit) {
	p := aiPlan{State: view, side: side, occupied: view.occupancy(), reserved: make([]bool, len(view.Cells))}
	var force []Unit
	for _, u := range view.Units {
		if u.Side != side {
			p.enemies = append(p.enemies, u)
			continue
		}
		if nation == "" || u.Nation == nation {
			force = append(force, u)
		}
		if n := len(u.Path); n > 0 {
			p.reserved[u.Path[n-1]] = true
		}
	}
	for at, c := range view.Cells {
		if !c.Objective {
			continue
		}
		if c.Owner == side {
			if nation == "" || c.Nation == nation {
				p.home = append(p.home, at)
			}
		} else {
			p.away = append(p.away, at)
		}
	}
	p.appoint(force)
	p.recruit(len(force))
	return p, force
}

func aiOrders(view *State, side string) []aiOrder {
	return nationalOrders(view, side, "")
}

func nationalOrders(view *State, side, nation string) []aiOrder {
	p, force := planForce(view, side, nation)
	force = p.coverHoldTowns(force)
	// 原版尺寸保留马恩河开局，大图按各处据点的兵力分别调度。
	if view.VictoryTarget > 0 || len(view.Cells) > 40*30 {
		if view.VictoryTarget > 0 {
			p.advanceVictory(force)
		} else {
			p.advanceFronts(force)
		}
		p.coordinateAssaults(force)
		return p.orders
	}

	// 中立点先遣骑兵抢占，敌方已开始计时时直接争夺敌占点。
	focus, lead, best := -1, -1, -1
	enemyLeads := p.HoldSide != "" && p.HoldSide != side
	for _, at := range p.away {
		for i, u := range force {
			score := 100 - p.distance(u.At, at)
			if u.Kind == "cavalry" {
				score += 5
			} else if u.Kind == "artillery" {
				score -= 5
			}
			if enemyLeads && p.Cells[at].Owner != "" || !enemyLeads && p.Cells[at].Owner == "" {
				score += 64
			}
			if score > best {
				focus, lead, best = at, i, score
			}
		}
	}
	// 留一支步兵照看最近的补给点。少量部队的自制剧本优先保证有兵可夺点。
	guard, nearest := -1, len(p.Cells)
	for i, u := range force {
		if u.Kind == "infantry" && i != lead && len(force) >= 3 {
			if d := p.homeDistance(u.At); d < nearest {
				guard, nearest = i, d
			}
		}
	}
	if lead >= 0 {
		p.assign(force[lead], focus, true, false, len(force))
	}
	for i, u := range force {
		if i != lead {
			p.assign(u, focus, false, i == guard, len(force))
		}
	}
	return p.orders
}

// 保留在任将领，只补空缺。攻击交给炮兵，防守优先步兵，补给优先断供或缺粮部队。
func (p *aiPlan) appoint(force []Unit) {
	var serving [4]bool
	for _, u := range p.Units {
		if u.Side == p.side {
			serving[u.General] = true
		}
	}
	for general := 1; general <= 3; general++ {
		if serving[general] {
			continue
		}
		best, selected := 0, -1
		for i, u := range force {
			if u.Fighting || u.General != 0 {
				continue
			}
			score := u.HP + u.XP
			switch general {
			case 1:
				if u.Kind == "artillery" {
					score += 80
				}
			case 2:
				if u.Kind == "infantry" {
					score += 60
				}
				if p.Cells[u.At].Objective {
					score += 20
				}
			case 3:
				score += 100 - u.Supply
				if u.CutOff {
					score += 60
				}
				if u.Kind == "artillery" || u.Kind == "cavalry" {
					score += 25
				}
			}
			if selected < 0 || score > best {
				selected, best = i, score
			}
		}
		if selected < 0 {
			return
		}
		force[selected].General = general
		p.issue(force[selected], "appoint", general)
	}
}

// 只从己方训练进度计算剩余名额，避开交火中心，优先靠前且有路可出的城镇。
func (p *aiPlan) recruit(strength int) {
	slots := min(musterLimit, musterArmyCap-strength)
	if slots <= 0 || strength == 0 {
		return
	}
	busy := make(map[int]bool)
	for _, m := range p.Musters {
		if m.Side != p.side {
			continue
		}
		if m.Until != 0 {
			slots--
		}
		busy[m.At] = true
	}
	for ; slots > 0; slots-- {
		best, town := 0, -1
		for _, at := range p.home {
			if busy[at] || p.Cells[at].Terrain != "town" || p.enemyDistance(at) <= 1 {
				continue
			}
			exits := 0
			p.neighbors(at, func(n int) {
				if p.passable(n) && p.occupied[n] == 0 && (!p.Cells[n].Objective || p.Cells[n].Owner == p.side) {
					exits++
				}
			})
			if exits == 0 && p.occupied[at] != 0 {
				continue
			}
			d := p.enemyDistance(at)
			for _, target := range p.away {
				d = min(d, p.distance(at, target))
			}
			score := exits - d
			if town < 0 || score > best {
				town, best = at, score
			}
		}
		if town < 0 {
			return
		}
		busy[town] = true
		p.orders = append(p.orders, aiOrder{action: "recruit", at: town})
	}
}

func (p *aiPlan) issue(u Unit, action string, at int) {
	p.orders = append(p.orders, aiOrder{u.ID, action, at})
	if at >= 0 && (action == "move" || action == "withdraw") {
		p.reserved[at] = true
	}
}

func (p *aiPlan) homeDistance(at int) int {
	d := len(p.Cells)
	for _, home := range p.home {
		d = min(d, p.distance(at, home))
	}
	return d
}

func (p *aiPlan) enemyDistance(at int) int {
	d := len(p.Cells)
	for _, enemy := range p.enemies {
		d = min(d, p.distance(at, enemy.At))
	}
	return d
}

// 旧接触只作预警，不能当作有驻军的格子或炮击目标。
func (p *aiPlan) threatened(at int) bool {
	if p.enemyDistance(at) <= 3 {
		return true
	}
	for _, c := range p.Contacts {
		if p.distance(at, c.At) <= 3 {
			return true
		}
	}
	return false
}

// 已发现的敌军可以作为攻击终点，不能借道穿过。寻路图只含投影中的单位。
func (p *aiPlan) march(u Unit, goal func(int) bool) bool {
	path := p.routeTo(&u, p.occupied, func(at int) bool {
		n := p.occupied[at]
		return !p.reserved[at] && (n == 0 || p.Units[n-1].Side != p.side) && goal(at)
	})
	if len(path) == 0 {
		return false
	}
	p.issue(u, "move", path[len(path)-1])
	return true
}

// 先处理接敌和整补，再为仍可调动的单位分派战略任务。
func (p *aiPlan) available(u Unit) bool {
	if u.RegroupUntil > p.Minute || u.Stance == "withdraw" || u.Stance == "barrage" {
		return false
	}
	threat := p.enemyDistance(u.At)
	if u.Fighting && (u.HP <= 40 || u.Morale <= 25 || u.Supply < 12 || u.Kind == "artillery" && threat == 1) {
		if p.withdraw(u, threat) {
			return false
		}
	}
	if u.Kind == "artillery" && threat > 1 && u.Supply >= 25 && u.ReadyAt <= p.Minute {
		if target := p.fireMission(u); target >= 0 {
			p.issue(u, "barrage", target)
			return false
		}
	}
	if u.Fighting || threat == 1 || u.Kind == "artillery" && threat <= 3 {
		return false
	}
	if u.CutOff && u.Supply <= 35 && len(p.home) > 0 {
		if p.homeDistance(u.At) > 1 && (len(u.Path) == 0 || p.homeDistance(u.Path[len(u.Path)-1]) > 1) {
			p.march(u, func(at int) bool { return p.homeDistance(at) <= 1 })
		}
		return false
	}
	if !u.CutOff && (u.Supply < 20 || u.Morale < 25) {
		if len(u.Path) > 0 {
			p.issue(u, "move", -1)
		}
		return false
	}
	return len(u.Path) == 0 && u.Stance != "scout"
}

func (p *aiPlan) assign(u Unit, focus int, lead, guard bool, count int) {
	if !p.available(u) {
		return
	}
	holding := p.HoldSide == p.side
	here := p.Cells[u.At]
	if here.Objective && (holding || guard || u.Kind == "infantry" && !lead && count >= 3) {
		if u.Kind == "infantry" && u.Stance != "dig" {
			p.issue(u, "dig", -1)
		} else if u.Kind == "cavalry" {
			p.scout(u)
		}
		return
	}
	if u.Kind == "cavalry" && !lead && p.scout(u) {
		return
	}
	if u.Kind == "artillery" && count > 1 && !lead {
		if holding {
			// 已经控制多数时就近掩护受威胁据点，避免炮兵越河追敌。
			focus = -1
			for _, at := range p.home {
				if p.threatened(at) && (focus < 0 || p.distance(at, u.At) < p.distance(focus, u.At)) {
					focus = at
				}
			}
		}
		if focus >= 0 && p.distance(u.At, focus) > 3 {
			p.march(u, func(at int) bool {
				return p.occupied[at] == 0 && p.distance(at, focus) == 3
			})
		}
		return
	}
	if guard || holding {
		if p.march(u, func(at int) bool {
			return p.Cells[at].Objective && p.Cells[at].Owner == p.side && p.threatened(at)
		}) {
			return
		}
		if u.Kind == "infantry" && p.march(u, func(at int) bool {
			return p.Cells[at].Objective && p.Cells[at].Owner == p.side
		}) {
			return
		}
	}
	if lead && focus >= 0 && !holding && p.march(u, func(at int) bool { return at == focus }) {
		return
	}
	if !holding && u.Kind == "infantry" && focus >= 0 && p.reserved[focus] && p.distance(u.At, focus) > 1 {
		if p.march(u, func(at int) bool { return p.distance(at, focus) == 1 }) {
			return
		}
	}
	if !holding && p.march(u, func(at int) bool {
		return p.Cells[at].Objective && p.Cells[at].Owner != p.side
	}) {
		return
	}
	p.march(u, func(at int) bool { return p.occupied[at] != 0 })
}

func (p *aiPlan) scout(u Unit) bool {
	if u.Supply < 30 || u.ReadyAt > p.Minute {
		return false
	}
	p.issue(u, "scout", -1)
	return true
}

// 只对现有接触开火，优先压制据点和敌炮，用公开的兵力档位选择残部。
func (p *aiPlan) fireMission(u Unit) int {
	target, best := -1, -1
	for _, enemy := range p.enemies {
		d := p.distance(u.At, enemy.At)
		if d < 2 || d > 4 {
			continue
		}
		// 邻格也承受弹片伤害，接战友军由直射火力掩护。
		friendly := false
		p.neighbors(enemy.At, func(at int) {
			if n := p.occupied[at]; n > 0 && p.Units[n-1].Side == p.side {
				friendly = true
			}
		})
		if friendly {
			continue
		}
		score := 100 - enemy.HP
		if p.Cells[enemy.At].Objective {
			score += 100
		}
		if enemy.Kind == "artillery" {
			score += 80
		}
		if score > best || score == best && enemy.At < target {
			target, best = enemy.At, score
		}
	}
	return target
}

// 脱离接触时不靠近已知敌军，优先拉开距离，再考虑掩体、补给和行军时间。
func (p *aiPlan) withdraw(u Unit, threat int) bool {
	target, best := -1, -10000
	p.neighbors(u.At, func(at int) {
		if !p.passable(at) || p.occupied[at] != 0 || p.reserved[at] {
			return
		}
		d := p.enemyDistance(at)
		if d < threat {
			return
		}
		score := 50*(d-threat) - p.travel(u.Kind, u.At, at)
		if len(p.home) > 0 {
			score += 12 * (p.homeDistance(u.At) - p.homeDistance(at))
		}
		switch p.Cells[at].Terrain {
		case "town", "trench", "forest", "hill":
			score += 15
		}
		if score > best {
			target, best = at, score
		}
	})
	if target < 0 {
		return false
	}
	p.issue(u, "withdraw", target)
	return true
}
