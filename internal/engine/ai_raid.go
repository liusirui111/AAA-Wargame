package engine

// 守时地图没有分值前线，先分配回援，余部再执行各自地图的抢点策略。
func (p *aiPlan) coverHoldTowns(force []Unit) []Unit {
	if p.VictoryTarget > 0 || len(p.enemies) == 0 || len(p.home) == 0 || len(force) == 0 {
		return force
	}
	var towns []victoryFront
	for _, at := range p.home {
		if p.Cells[at].Terrain == "town" && p.enemyDistance(at) <= 3 {
			towns = append(towns, victoryFront{aiFront: aiFront{at: at, threatened: true}, defend: true})
		}
	}
	_, committed := p.screenRaids(towns, force)
	remaining := force[:0]
	for _, u := range force {
		if !committed[u.ID] {
			remaining = append(remaining, u)
		}
	}
	return remaining
}

func (p *aiPlan) raidersNear(at int) (Unit, int) {
	var raid Unit
	count := 0
	for _, enemy := range p.enemies {
		if p.distance(enemy.At, at) <= 4 {
			raid = enemy
			count++
		}
	}
	return raid, count
}

// 普通侧城遭一支部队袭扰时，只派一支附近的预备队。中枢、决胜点和成群来敌仍交给全线调度。
func (p *aiPlan) screenRaids(fronts []victoryFront, force []Unit) ([]victoryFront, map[string]bool) {
	committed := make(map[string]bool)
	covered := make(map[int]bool)
	// 同一军标可能同时威胁两座相邻城，先核对在途回援，避免下一轮又从另一座城增调。
	for _, at := range p.home {
		if p.reserved[at] && p.Cells[at].Terrain == "town" {
			for _, enemy := range p.enemies {
				if p.distance(enemy.At, at) <= 3 {
					covered[enemy.At] = true
				}
			}
		}
	}
	remaining := make([]victoryFront, 0, len(fronts))
	for _, f := range fronts {
		c := p.Cells[f.at]
		if !f.defend || !f.threatened || f.critical || c.HQ != "" || c.Terrain != "town" {
			remaining = append(remaining, f)
			continue
		}
		raid, count := p.raidersNear(f.at)
		if count != 1 {
			remaining = append(remaining, f)
			continue
		}
		// 已进城或正在赶赴的守军足够应对单个军标，不因敌人反复出现继续添兵。
		if n := p.occupied[f.at]; n != 0 {
			for _, u := range force {
				if u.At != f.at || u.Kind == "artillery" || len(u.Path) != 0 || u.Routed || u.Fighting {
					continue
				}
				if u.RegroupUntil <= p.Minute && u.Kind == "infantry" && u.Stance == "" {
					p.issue(u, "dig", -1)
				}
				committed[u.ID] = true
			}
			continue
		}
		if p.reserved[f.at] || covered[raid.At] || raid.Kind == "artillery" || p.distance(raid.At, f.at) > 3 {
			continue
		}
		// 只按可见军标与地形估算最快进城时间，交战时允许一轮近战的反应余量。
		deadline := p.raidArrival(raid, f.at)
		if deadline == 0 || deadline > 90 {
			continue
		}
		best, index := deadline+5, -1
		for i, u := range force {
			if committed[u.ID] || u.Kind == "artillery" || u.Routed || u.Fighting || u.CutOff ||
				u.RegroupUntil > p.Minute || u.Stance != "" || u.HP <= 40 || u.Morale <= 25 || u.Supply < 36 ||
				p.Cells[u.At].Objective || p.Cells[u.At].Terrain == "bridge" || p.distance(u.At, f.at) > 5 || p.enemyDistance(u.At) <= 1 {
				continue
			}
			// 仅从闲置部队或长途进攻的后队抽调，不打断短途行军、续站和已发出的回援。
			if n := len(u.Path); n > 0 {
				dest := p.Cells[u.Path[n-1]]
				if n < 5 || len(u.Waypoints) > 0 || !dest.Objective || dest.Owner == p.side || dest.HQ != "" {
					continue
				}
				decisive := false
				for _, goal := range fronts {
					if goal.at == u.Path[n-1] && goal.critical {
						decisive = true
					}
				}
				if decisive {
					continue
				}
			}
			if eta := p.raidArrival(u, f.at); eta > 0 && (eta < best || eta == best && index < 0) {
				index, best = i, eta
			}
		}
		if index >= 0 {
			u := force[index]
			if n := len(u.Path); n > 0 {
				// 释放被回援命令替代的原终点，让主力继续向原目标推进。
				old := u.Path[n-1]
				p.reserved[old] = false
				for _, other := range p.Units {
					if size := len(other.Path); other.Side == p.side && other.ID != u.ID && !committed[other.ID] && size > 0 && other.Path[size-1] == old {
						p.reserved[old] = true
						break
					}
				}
			}
			p.issue(u, "move", f.at)
			committed[u.ID], covered[raid.At] = true, true
		}
	}
	return remaining, committed
}

func (p *aiPlan) raidArrival(u Unit, target int) int {
	minutes, from := 0, u.At
	for _, at := range p.route(&u, target, p.occupied) {
		minutes += p.travel(u.Kind, from, at)
		from = at
	}
	return minutes
}
