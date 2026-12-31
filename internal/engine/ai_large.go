package engine

// 每次按己方当前位置和已有行军终点重建兵力分布，无需在存档中保存额外状态。
type aiFront struct {
	at         int
	assigned   int
	guns       int
	threatened bool
}

func (p *aiPlan) advanceFronts(force []Unit) {
	var mobile []Unit
	guards := len(force) / 4
	lineUnits := 0
	for _, u := range force {
		if u.Kind != "artillery" {
			lineUnits++
		}
	}
	for _, u := range force {
		if !p.available(u) {
			continue
		}
		if p.Cells[u.At].Objective && u.Kind == "infantry" && (guards > 0 || p.HoldSide == p.side) {
			guards--
			if u.Stance != "dig" {
				p.issue(u, "dig", -1)
			}
			continue
		}
		mobile = append(mobile, u)
	}
	if len(mobile) == 0 {
		return
	}
	var fronts []aiFront
	for _, points := range [][]int{p.away, p.home} {
		for _, at := range points {
			// 单兵袭扰的城市已在回援阶段安排守军，避免大图调度重复增派。
			if p.Cells[at].Owner == p.side && p.Cells[at].Terrain == "town" && (p.reserved[at] || p.occupied[at] != 0) {
				if raid, count := p.raidersNear(at); count == 1 && p.distance(raid.At, at) <= 3 {
					continue
				}
			}
			fronts = append(fronts, aiFront{at: at, threatened: p.threatened(at)})
		}
	}
	for _, u := range force {
		at := u.At
		if n := len(u.Path); n > 0 {
			at = u.Path[n-1]
		}
		nearest, d := -1, 4
		for i, f := range fronts {
			if dist := p.distance(at, f.at); dist < d {
				nearest, d = i, dist
			}
		}
		if nearest >= 0 {
			if u.Kind == "artillery" {
				fronts[nearest].guns++
			} else {
				fronts[nearest].assigned++
			}
		}
	}
	// 骑兵先选空缺据点，步兵接应或防守，最后为各线炮兵选阵地。
	for _, kind := range []string{"cavalry", "infantry", "artillery"} {
		for _, u := range mobile {
			if u.Kind != kind {
				continue
			}
			if kind == "cavalry" && (p.Cells[u.At].Objective || p.threatened(u.At)) && p.scout(u) {
				continue
			}
			p.dispatch(u, fronts, lineUnits)
		}
	}
}

func (p *aiPlan) dispatch(u Unit, fronts []aiFront, lineUnits int) {
	gun := u.Kind == "artillery" && lineUnits > 0
	best, selected := -1, -1
	for i, f := range fronts {
		owner := p.Cells[f.at].Owner
		d := p.distance(u.At, f.at)
		score := 200 - d
		switch {
		case owner == p.side:
			if f.threatened {
				score += 24
			} else if p.HoldSide != p.side {
				if u.Kind != "infantry" || f.assigned > 0 || lineUnits < 3 {
					continue
				}
				score -= 14
			}
		case p.HoldSide == p.side:
			score -= 30
		case owner == "" && p.HoldSide == "":
			score += 30
		case owner != "" && p.HoldSide != "":
			score += 30
		}
		if gun {
			score += min(3, f.assigned)*6 - f.guns*26
		} else {
			score -= f.assigned * 17
		}
		if selected < 0 || score > best {
			best, selected = score, i
		}
	}
	if selected < 0 {
		return
	}
	f := &fronts[selected]
	if gun {
		if p.distance(u.At, f.at) <= 3 {
			return
		}
		if p.stageNear(u, f.at, 3) {
			f.guns++
		}
		return
	}
	if u.At == f.at {
		return
	}
	n := p.occupied[f.at]
	if !p.reserved[f.at] && (n == 0 || p.Units[n-1].Side != p.side) {
		p.issue(u, "move", f.at)
		f.assigned++
	} else if p.distance(u.At, f.at) > 1 && p.stageNear(u, f.at, 1) {
		f.assigned++
	}
}

// 只比较据点周围一圈候选格，实际路线交给与玩家相同的行军命令计算一次。
func (p *aiPlan) stageNear(u Unit, center, radius int) bool {
	x, y := center%p.Width, center/p.Width
	best, target := 0, -1
	for row := max(0, y-radius); row <= min(p.Height-1, y+radius); row++ {
		for col := max(0, x-radius); col <= min(p.Width-1, x+radius); col++ {
			at := row*p.Width + col
			if !p.passable(at) || p.occupied[at] != 0 || p.reserved[at] || p.distance(at, center) != radius {
				continue
			}
			score := p.distance(u.At, at) * 2
			if p.Cells[at].Road {
				score--
			}
			if target < 0 || score < best {
				best, target = score, at
			}
		}
	}
	if target < 0 {
		return false
	}
	p.issue(u, "move", target)
	return true
}
