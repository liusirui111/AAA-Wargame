package engine

// 每轮从阵营快照重算。中枢归属、旗色和分数公开，驻军与威胁只取当前目视。
type victoryFront struct {
	aiFront
	priority int
	defend   bool
	critical bool
}

func (p *aiPlan) victoryFronts() []victoryFront {
	v := p.score()
	ours, theirs := v.blue, v.red
	homeHQ, awayHQ := v.blueHQ-v.blueLost, v.redHQ-v.redLost
	if p.side == "red" {
		ours, theirs = theirs, ours
		homeHQ, awayHQ = awayHQ, homeHQ
	}
	// 敌军只差一城时，夺回足够分值可使其即便得手也达不到胜利线。
	swing := 0
	for _, at := range p.home {
		swing = max(swing, max(1, p.Cells[at].VP))
	}
	for _, at := range p.away {
		if c := p.Cells[at]; c.Owner == "" {
			swing = max(swing, max(1, c.VP))
		}
	}
	deny := theirs + swing - p.VictoryTarget
	fronts := make([]victoryFront, 0, len(p.home)+len(p.away))
	for _, at := range p.home {
		c := p.Cells[at]
		vp := max(1, c.VP)
		threat := p.enemyDistance(at) <= 4
		last := c.HQ == p.side && homeHQ == 1
		critical := last || theirs+vp >= p.VictoryTarget
		if !threat && c.HQ == "" && !critical {
			continue
		}
		score := 24 + 4*vp
		if c.HQ != "" {
			score += 52
		}
		if critical {
			score += 50
		}
		if threat {
			score += 56
			if critical {
				score += 140
			}
		}
		fronts = append(fronts, victoryFront{aiFront{at: at, threatened: threat}, score, true, critical})
	}
	for _, at := range p.away {
		c := p.Cells[at]
		vp := max(1, c.VP)
		win := ours+vp >= p.VictoryTarget || c.HQ == opposingSide(p.side) && awayHQ == 1
		score := 48 + 6*vp
		if c.Owner != "" {
			score += 10
			if deny >= 0 && vp > deny {
				score += 36
			}
		} else if theirs+vp >= p.VictoryTarget {
			score += 72
		}
		if c.HQ == p.side {
			score += 58
			if homeHQ == 1 {
				score += 60
			}
		} else if c.HQ != "" {
			score += 20
		}
		if win {
			// 多座城均可制胜时，优先抢最近一座，避免为了富余分值绕远。
			score = 250
		}
		fronts = append(fronts, victoryFront{aiFront: aiFront{at: at}, priority: score, critical: win})
	}
	return fronts
}

// 比较所有待命部队与各城的距离，逐次选出最佳搭配。实际寻路仍只由普通行军命令执行。
func (p *aiPlan) advanceVictory(force []Unit) {
	fronts := p.victoryFronts()
	var committed map[string]bool
	if len(p.enemies) != 0 {
		fronts, committed = p.screenRaids(fronts, force)
	}
	var mobile, guns []Unit
	lineUnits := 0
	for _, u := range force {
		if u.Kind != "artillery" {
			lineUnits++
		}
	}
	for _, u := range force {
		if committed[u.ID] {
			continue
		}
		// 失守即败的城市不能在交火中主动撤空，崩溃后的强制撤退仍由战斗规则决定。
		hold := false
		if u.Fighting && p.Cells[u.At].Objective {
			for _, f := range fronts {
				if f.at == u.At && f.defend && f.critical {
					hold = true
					break
				}
			}
		}
		if !hold && p.available(u) {
			if u.Kind == "artillery" && lineUnits > 0 {
				guns = append(guns, u)
			} else {
				mobile = append(mobile, u)
			}
			continue
		}
		if u.RegroupUntil > p.Minute || u.Stance == "withdraw" {
			continue
		}
		at := u.At
		if n := len(u.Path); n > 0 && !u.Fighting {
			at = u.Path[n-1]
			// 行军中只有近处的决胜机会或紧急回防能改变原令，已赴决胜点者不反复改道。
			if u.Kind != "artillery" && u.Supply > 35 && u.Morale >= 25 && p.redirectVictory(u, at, fronts) {
				continue
			}
		}
		nearest, dist := -1, 2
		if u.Kind == "artillery" {
			dist = 4
		}
		for i, f := range fronts {
			if d := p.distance(at, f.at); d < dist {
				nearest, dist = i, d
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

	// 按全军地面兵力留守约三分之一，防止主力出发后因待命人数骤降而撤空后方。
	guards := (lineUnits + 1) / 3
	for _, f := range fronts {
		if f.defend {
			guards -= f.assigned
		}
	}
	for len(mobile) > 0 {
		best, unit, goal := 0, -1, -1
		for i, f := range fronts {
			if f.defend && (!f.threatened && (guards <= 0 || f.assigned > 0) || f.assigned >= 3) {
				continue
			}
			if f.assigned >= 6 {
				continue
			}
			for j, u := range mobile {
				d := p.distance(u.At, f.at)
				score := f.priority - d*3 - f.assigned*28
				if f.critical && f.assigned > 0 {
					score -= 75
				}
				if f.defend && u.Kind == "infantry" {
					score += 12
				}
				if f.defend && d == 0 {
					score += 42
				}
				if !f.defend && u.Kind == "cavalry" {
					score += min(d, 20)
				}
				if unit < 0 || score > best {
					best, unit, goal = score, j, i
				}
			}
		}
		if unit < 0 {
			break
		}
		f, u := &fronts[goal], mobile[unit]
		mobile = append(mobile[:unit], mobile[unit+1:]...)
		if f.defend {
			guards--
		}
		n := p.occupied[f.at]
		switch {
		case u.At == f.at:
			if u.Kind == "infantry" && u.Stance != "dig" {
				p.issue(u, "dig", -1)
			}
		case !p.reserved[f.at] && (n == 0 || p.Units[n-1].Side != p.side):
			p.issue(u, "move", f.at)
		case p.distance(u.At, f.at) > 1:
			p.stageNear(u, f.at, 1)
		}
		f.assigned++
	}
	// 火炮掩护已投入地面部队的进攻或救援，避免单炮抢占遥远空城。
	for _, u := range guns {
		best, goal := 0, -1
		for i, f := range fronts {
			if f.assigned == 0 || f.defend && !f.threatened {
				continue
			}
			score := f.priority/3 + min(f.assigned, 3)*8 - f.guns*36 - 2*p.distance(u.At, f.at)
			if goal < 0 || score > best {
				best, goal = score, i
			}
		}
		if goal >= 0 {
			f := &fronts[goal]
			if p.distance(u.At, f.at) <= 3 || p.stageNear(u, f.at, 3) {
				f.guns++
			}
		}
	}
}

func (p *aiPlan) redirectVictory(u Unit, destination int, fronts []victoryFront) bool {
	goal, best := -1, 0
	for i, f := range fronts {
		if !f.critical {
			continue
		}
		if p.distance(destination, f.at) <= 1 {
			return false
		}
		if f.defend && !f.threatened || f.assigned != 0 || p.reserved[f.at] || p.occupied[f.at] != 0 && u.At != f.at {
			continue
		}
		d := p.distance(u.At, f.at)
		if d <= 5 && d+1 < len(u.Path) && f.priority-3*d > best {
			goal, best = i, f.priority-3*d
		}
	}
	if goal < 0 {
		return false
	}
	f := &fronts[goal]
	p.issue(u, "move", f.at)
	f.assigned++
	return true
}
