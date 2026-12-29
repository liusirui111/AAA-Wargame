package engine

// 以主攻部队最先接敌的格子为正面。桥头守军可能在据点对岸，不能把桥本身当作炮击目标。
type aiAssault struct {
	objective, defender, approach int
}

func (p *aiPlan) coordinateAssaults(force []Unit) {
	if len(p.enemies) == 0 || p.HoldSide == p.side {
		return
	}
	moves := make(map[string]*aiOrder)
	for i := range p.orders {
		o := &p.orders[i]
		if o.action == "move" && o.at >= 0 {
			moves[o.id] = o
		}
	}
	if len(moves) == 0 {
		return
	}
	// 战略调度已分好主攻目标。只调整本轮新发的进攻行军，保留接敌、回防和整补任务。
	var attacks []aiAssault
	for _, u := range force {
		order := moves[u.ID]
		if order == nil {
			continue
		}
		goal := order.at
		if u.Routed || u.Fighting || u.CutOff || u.RegroupUntil > p.Minute || len(u.Path) > 0 ||
			u.HP <= 40 || u.Morale <= 25 || u.Supply < 25 || p.Cells[u.At].Objective ||
			p.homeDistance(goal) <= 1 || p.homeDistance(u.At) <= 1 && p.threatened(u.At) {
			delete(moves, u.ID)
			continue
		}
		if !p.Cells[goal].Objective {
			continue
		}
		// 有人接应的远征步兵可就近侧击。近处主攻、单独夺点和中枢任务不改道。
		if u.Kind == "infantry" && p.Cells[goal].HQ == "" && p.distance(u.At, goal) > 4 && p.enemyDistance(goal) > 1 {
			continue
		}
		delete(moves, u.ID)
		if u.Kind == "artillery" || p.enemyDistance(goal) > 1 || p.distance(u.At, goal) > 6 {
			continue
		}
		path := p.route(&u, goal, p.occupied)
		for _, at := range path {
			if p.enemyDistance(at) > 1 {
				continue
			}
			if p.distance(at, goal) <= 1 {
				u.At = at
				if j := p.directTarget(&u, p.Visible); j >= 0 && p.distance(p.Units[j].At, goal) <= 1 {
					attacks = append(attacks, aiAssault{goal, p.Units[j].At, at})
				}
			}
			break
		}
	}
	for _, a := range attacks {
		p.supportAssault(a, force, moves)
	}
}

// 每处正面最多补一支侧翼和一门炮。把在途增援也算进去，避免每十分钟再抽一批人。
func (p *aiPlan) supportAssault(a aiAssault, force []Unit, moves map[string]*aiOrder) {
	flank, gun := false, false
	for _, u := range force {
		if u.Routed || u.RegroupUntil > p.Minute || u.Stance == "withdraw" {
			continue
		}
		at := u.At
		if n := len(u.Path); n > 0 && !u.Fighting {
			at = u.Path[n-1]
		}
		if u.Kind == "artillery" {
			gun = gun || p.distance(at, a.defender) <= 3 || u.Stance == "barrage" && u.Aim == a.defender
		} else if p.distance(at, a.defender) == 1 && p.distance(at, a.approach) >= 2 {
			flank = true
		}
	}
	if !flank {
		p.assaultPosition(a, force, moves, false)
	}
	if !gun {
		p.assaultPosition(a, force, moves, true)
	}
}

func (p *aiPlan) assaultPosition(a aiAssault, force []Unit, moves map[string]*aiOrder, gun bool) {
	best, target, cost := -1, -1, len(p.Cells)
	var relief *aiOrder
	for i, u := range force {
		order := moves[u.ID]
		if order == nil || gun != (u.Kind == "artillery") {
			continue
		}
		d := p.distance(u.At, a.defender)
		if d > 6 || gun && p.homeDistance(order.at) <= 3 {
			continue
		}
		var replacement *aiOrder
		if p.Cells[order.at].Objective {
			if d+2 > p.distance(u.At, order.at) {
				continue
			}
			for _, other := range force {
				next := moves[other.ID]
				if next != nil && other.Kind != "artillery" && !p.Cells[next.at].Objective && p.distance(next.at, order.at) == 1 {
					replacement = next
					break
				}
			}
			if replacement == nil {
				continue
			}
		}
		score := 2 * d
		if p.distance(order.at, a.objective) <= 3 {
			score -= 4
		}
		if u.Kind == "cavalry" {
			score--
		}
		if score >= cost {
			continue
		}
		// 步骑从相隔至少两格的方向接敌，火炮在主攻一侧的射程外沿展开。
		path := p.routeTo(&u, p.occupied, func(at int) bool {
			if p.occupied[at] != 0 || p.Cells[at].Objective || p.reserved[at] && at != order.at {
				return false
			}
			if gun {
				return p.distance(at, a.defender) == 3 && p.distance(at, a.approach) == 2 && p.enemyDistance(at) == 3
			}
			return p.distance(at, a.defender) == 1 && p.distance(at, a.approach) >= 2
		})
		if len(path) == 0 || len(path) > 8 {
			continue
		}
		// 最快路线若在半路先接敌，改选另一支能绕到侧面的部队。
		for _, at := range path {
			if p.enemyDistance(at) <= p.directRange(&u) {
				u.At = at
				break
			}
		}
		if u.At != path[len(path)-1] {
			continue
		}
		if j := p.directTarget(&u, p.Visible); j >= 0 && p.Units[j].At == a.defender {
			best, target, cost, relief = i, u.At, score, replacement
		}
	}
	if best < 0 {
		return
	}
	u := force[best]
	order := moves[u.ID]
	p.reserved[order.at] = false
	// 接应部队直接接管原来的夺点任务，不能只在城外停下。
	if relief != nil {
		p.reserved[relief.at] = false
		relief.at = order.at
		p.reserved[relief.at] = true
		delete(moves, relief.id)
	}
	order.at = target
	p.reserved[order.at] = true
	delete(moves, u.ID)
}
