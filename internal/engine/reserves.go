package engine

import "slices"

// 防守先确定要保住的线段，再调动预备队。不能为了抢先填一个缺口而调走另一处守军。
func (d *deployment) holdFront(troops []*Unit) {
	if len(troops) == 0 {
		return
	}
	slots := d.defenseSlots(troops)
	primary := slots[:min(len(troops), len(slots))]
	// 先保留正在赴任的部队，路过另一处空段时不改变原命令。
	for _, u := range troops {
		at, ok := d.army.Targets[u.ID]
		if !ok || !slices.Contains(primary, at) {
			continue
		}
		if u.At == at || len(u.Path) > 0 && u.Path[len(u.Path)-1] == at {
			d.send(u, at)
		}
	}
	for _, u := range troops {
		if _, assigned := d.targets[u.ID]; !assigned && slices.Contains(primary, u.At) {
			d.send(u, u.At)
		}
	}
	free := slices.DeleteFunc(troops, func(u *Unit) bool {
		_, assigned := d.targets[u.ID]
		return assigned
	})
	minimum := make(map[string]int)
	for _, at := range slots {
		if len(free) == 0 {
			return
		}
		if d.taken[at] {
			continue
		}
		i := d.fastestRelief(free, at, minimum)
		if i >= 0 && d.send(free[i], at) {
			free = slices.Delete(free, i, i+1)
		}
	}
	if len(free) > 0 {
		d.reserve(free)
	}
}

// 据点优先于普通阵地，在同类目标间优先覆盖最大缺口。阵位次序由画线方向确定。
func (d *deployment) defenseSlots(troops []*Unit) []int {
	previous := make(map[int]bool, len(troops))
	for _, u := range troops {
		if at, ok := d.army.Targets[u.ID]; ok {
			previous[at] = true
		}
	}
	n := len(d.line)
	gaps := make([]int, n)
	for i := range gaps {
		gaps[i] = n
	}
	cover := func(slot int) {
		for i := range gaps {
			gaps[i] = min(gaps[i], abs(i-slot))
		}
	}
	for i, at := range d.line {
		k := d.known[at]
		if d.taken[at] || k != 0 && d.Units[k-1].Side == d.army.Side && d.Units[k-1].Kind == "artillery" {
			cover(i)
		}
	}
	slots := make([]int, 0, n)
	for {
		slot, priority, best := -1, -1, -1
		for i, at := range d.line {
			if gaps[i] == 0 {
				continue
			}
			c := d.Cells[at]
			rank := 0
			if c.Objective {
				rank = 1
			}
			// 有后续阶段时，先消除会阻止换线的敌占据点与目视接触。
			if len(d.army.Queue) > 0 && (c.Objective && c.Owner != d.army.Side || d.enemy(at)) {
				rank = 2
			}
			// 同级要地优先留守。兵力不足时不能为了匀开间距，在几个据点之间来回换防。
			if rank > 0 {
				rank *= 2
				if previous[at] {
					rank++
				}
			}
			score := gaps[i] * 8
			switch c.Terrain {
			case "town", "trench":
				score += 6
			case "hill", "forest":
				score += 3
			}
			if previous[at] && gaps[i] < n {
				score++
			}
			if rank > priority || rank == priority && score > best {
				slot, priority, best = i, rank, score
			}
		}
		if slot < 0 {
			return slots
		}
		slots = append(slots, d.line[slot])
		cover(slot)
	}
}

// 采用普通行军的已知占位、地形耗时和借道进度。等时保留己方部队原顺序。
func (d *deployment) fastestRelief(units []*Unit, at int, minimum map[string]int) int {
	if len(units) == 1 {
		return 0
	}
	// 先按乐观耗时排队。即使全程走最快地形也赶不上的部队，无需再搜索整张地图。
	type candidate struct{ index, lower int }
	order := make([]candidate, 0, len(units))
	for i, u := range units {
		if u.At == at {
			return i
		}
		if minimum[u.Kind] == 0 {
			// 对每个目的格假设出发格同样有路，取全图最低单步耗时。
			step := d.travel(u.Kind, u.At, u.At)
			for j := range d.Cells {
				step = min(step, d.travel(u.Kind, j, j))
			}
			minimum[u.Kind] = step
		}
		paid := d.marchLeg(u, d.known).paid(u.Progress) + u.TransitCredit
		order = append(order, candidate{i, d.distance(u.At, at)*minimum[u.Kind] - paid})
	}
	slices.SortFunc(order, func(a, b candidate) int {
		if a.lower != b.lower {
			return a.lower - b.lower
		}
		return a.index - b.index
	})
	best, minutes := -1, 0
	for _, option := range order {
		if best >= 0 && option.lower > minutes {
			break
		}
		i := option.index
		u := units[i]
		path := d.route(u, at, d.known)
		if len(path) == 0 {
			continue
		}
		march := *u
		d.redirect(&march, path)
		if eta := d.remainingMarch(&march); best < 0 || eta < minutes || eta == minutes && i < best {
			best, minutes = i, eta
		}
	}
	return best
}
