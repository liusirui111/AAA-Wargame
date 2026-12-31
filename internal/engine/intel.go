package engine

import (
	"maps"
	"slices"
	"strconv"
)

const contactLifetime = 60

// Vision 合并本阵营所有观察者的视野，空格与有驻军的格使用同一判定。
func (s *State) Vision(side string) []bool {
	visible := make([]bool, len(s.Cells))
	if side != "blue" && side != "red" {
		return visible
	}
	if s.Winner != "" {
		for i := range visible {
			visible[i] = true
		}
		return visible
	}
	// 城镇哨戒只看当前归属，旧目击和征兵队列都不会提供视野。
	for at := range s.Cells {
		c := &s.Cells[at]
		if c.Objective && c.Owner == side && c.Terrain == "town" {
			visible[at] = true
			s.neighbors(at, func(next int) { visible[next] = true })
		}
	}
	for _, u := range s.Units {
		if u.Side != side {
			continue
		}
		radius := 2
		switch u.Kind {
		case "cavalry":
			radius = 3
			if u.Stance == "scout" && s.Minute < u.Until {
				radius += 2
			}
		case "artillery":
			radius = 1
		}
		if s.Cells[u.At].Terrain == "hill" {
			radius++
		}
		x, y := u.At%s.Width, u.At/s.Width
		for row := max(0, y-radius); row <= min(s.Height-1, y+radius); row++ {
			for col := max(0, x-radius); col <= min(s.Width-1, x+radius); col++ {
				at := row*s.Width + col
				if visible[at] {
					continue
				}
				limit := radius
				switch s.Cells[at].Terrain {
				case "forest", "trench":
					// 隐蔽地形缩短一格观察距离，相邻始终能接敌。
					limit = max(1, limit-1)
				}
				visible[at] = s.distance(u.At, at) <= limit
			}
		}
	}
	return visible
}

// KnownOccupancy 保持原单位下标加一的编码，旧情报不参与寻路。
func (s *State) KnownOccupancy(side string) []int {
	return s.visibleOccupancy(s.Vision(side))
}

func (s *State) visibleOccupancy(visible []bool) []int {
	occupied := make([]int, len(s.Cells))
	for i, u := range s.Units {
		if visible[u.At] {
			occupied[u.At] = i + 1
		}
	}
	return occupied
}

func (s *State) staleContact(c Contact, visible []bool) bool {
	return c.At >= 0 && c.At < len(visible) && !visible[c.At] &&
		c.Minute >= 0 && c.Minute <= s.Minute && s.Minute-c.Minute < contactLifetime
}

// UpdateIntel 仅据目击更新记忆，雾中移动或阵亡均不能改变旧记录。
func (s *State) UpdateIntel() {
	if s.Intel == nil {
		s.Intel = make(map[string]*IntelLog, 2)
	}
	for _, side := range []string{"blue", "red"} {
		visible := s.Vision(side)
		for i := range s.Armies {
			a := &s.Armies[i]
			if a.Side == side && a.FireAt != nil && (s.Winner != "" || !s.canFocus(a, *a.FireAt, visible)) {
				a.FireAt = nil
			}
		}
		log := s.Intel[side]
		if log == nil {
			log = &IntelLog{}
			s.Intel[side] = log
		}
		if log.Seen == nil {
			log.Seen = make(map[string]Contact)
		}
		for id, c := range log.Seen {
			if !s.staleContact(c, visible) {
				delete(log.Seen, id)
			}
		}
		for _, u := range s.Units {
			if u.Side != side && visible[u.At] {
				log.Seen[u.ID] = Contact{At: u.At, Kind: u.Kind, Minute: s.Minute}
			}
		}
	}
}

// ViewFor 创建独立的阵营快照，只显式复制允许下发的字段。
func (s *State) ViewFor(side string) *State {
	view := &State{
		Scenario: Scenario{
			Name: s.Name, Width: s.Width, Height: s.Height,
			VictoryTarget: s.VictoryTarget, Theater: s.Theater,
			Cells: slices.Clone(s.Cells), Units: []Unit{},
		},
		Minute: s.Minute, Winner: s.Winner, HoldSide: s.HoldSide, HoldMinutes: s.HoldMinutes,
		Surrendered: s.Surrendered,
		Settlement:  s.Settlement.normalized(s.VictoryTarget),
		Visible:     s.Vision(side),
	}
	player := side == "blue" || side == "red"
	if player || s.Winner != "" {
		if s.NationLosses != nil {
			view.NationLosses = make(map[string]CasualtyCount)
			for nation, loss := range s.NationLosses {
				if s.Winner != "" || nationSide(nation) == side {
					view.NationLosses[nation] = loss
				}
			}
		}
		totals, since := s.casualtyTotals()
		view.CasualtiesSince = since
		attrition, attritionSince := s.attritionTotals()
		view.AttritionLossesSince = attritionSince
		sectors, sectorSince := s.sectorTotals()
		view.SectorLossesSince = sectorSince
		kinds, kindSince := s.kindTotals()
		view.KindLossesSince = kindSince
		if s.Winner != "" {
			view.Casualties = totals
			view.AttritionLosses = attrition
			view.SectorLosses = sectors
			view.KindLosses = kinds
		} else {
			*view.Casualties.forSide(side) = *totals.forSide(side)
			*view.AttritionLosses.forSide(side) = *attrition.forSide(side)
			*view.SectorLosses.forSide(side) = *sectors.forSide(side)
			*view.KindLosses.forSide(side) = *kinds.forSide(side)
		}
	}
	for _, e := range s.Events {
		if e.Audience != "" && (!player || e.Audience != side) {
			continue
		}
		// 终局仍只保留本方实算的编号。公共事件和无实算的旧事件不关联部队。
		// 停军也是本方私有事件，必须能确认归属，不能通过补写实算来显示编号。
		if e.Category == eventMarchStop {
			if !s.validEventUnit(e) {
				continue
			}
		} else if e.UnitID != "" && (e.Calc == "" || !s.validEventUnit(e)) {
			e.UnitID = ""
		}
		e.Audience = ""
		if e.Impact != nil {
			hit := *e.Impact
			e.Impact = &hit
		}
		if e.From != nil {
			from := *e.From
			e.From = &from
		}
		if e.At != nil {
			at := *e.At
			e.At = &at
		}
		view.Events = append(view.Events, e)
	}
	if !player {
		return view
	}
	// 军费仅本阵营共享，终局也不公开对手余额。
	if balance, ok := s.Funds[side]; ok {
		view.Funds = map[string]int{side: balance}
	}
	view.Battles = s.BattleReadout(side)
	var known []int
	// 集团军编制和作战计划仅在本阵营共享，终局也保持隔离。
	for _, a := range s.Armies {
		if a.Side != side {
			continue
		}
		a.Members = slices.Clone(a.Members)
		if a.FireAt != nil {
			at := *a.FireAt
			a.FireAt = &at
		}
		a.Front = slices.Clone(a.Front)
		a.Offensive = slices.Clone(a.Offensive)
		a.Targets = maps.Clone(a.Targets)
		a.Manual = slices.Clone(a.Manual)
		a.Queue = slices.Clone(a.Queue)
		for i := range a.Queue {
			a.Queue[i].Line = slices.Clone(a.Queue[i].Line)
		}
		if len(a.Queue) > 0 && s.Winner == "" {
			if known == nil {
				known = s.visibleOccupancy(view.Visible)
			}
			p := s.stageProgress(&a, known)
			a.Progress = &p
		}
		view.Armies = append(view.Armies, a)
	}
	for _, m := range s.Musters {
		if m.Side == side || s.Winner != "" {
			// 终局公开征兵记录时，集结命令仍只发给本方。
			if m.Side != side {
				m.RallyAt = nil
			} else if m.RallyAt != nil {
				at := *m.RallyAt
				m.RallyAt = &at
			}
			view.Musters = append(view.Musters, m)
		}
	}
	var enemies []Unit
	for _, u := range s.Units {
		if !view.Visible[u.At] {
			continue
		}
		if u.Side == side || s.Winner != "" {
			u.RoutTurned = false
			u.TransitCredit = 0
			// 终局开放全图，经验和将领信息仍仅限己方。
			if u.Side != side {
				u.XP, u.General = 0, 0
				u.Disruption, u.RegroupUntil = 0, 0
				u.Routed, u.RoutTo = false, nil
				u.AutoBarrage, u.AutoAim = false, false
				// 统一隐藏敌军余下路线，避免从终点还原计划或判断是否编组。
				u.Path, u.Progress, u.Waypoints = nil, 0, nil
				// 旧存档的撤退目标还会写入瞄准格，不能只清理路线。
				if u.Stance == "withdraw" {
					u.Stance, u.Aim, u.Until = "", 0, 0
				}
			} else {
				u.Path = slices.Clone(u.Path)
				u.Waypoints = slices.Clone(u.Waypoints)
				if u.RoutTo != nil {
					at := *u.RoutTo
					u.RoutTo = &at
				}
			}
			view.Units = append(view.Units, u)
			continue
		}
		// 格号只标识当前军标，冒号不会与合法的部队编号冲突。
		enemies = append(enemies, Unit{
			ID: "contact:" + strconv.Itoa(u.At), Side: u.Side, Kind: u.Kind, At: u.At,
			HP: (u.HP + 24) / 25 * 25, Aim: -1,
		})
	}
	// 以公开位置排序，避免通过数组顺序识别敌军或推断剧本下标。
	slices.SortFunc(enemies, func(a, b Unit) int { return a.At - b.At })
	view.Units = append(view.Units, enemies...)
	if log := s.Intel[side]; log != nil {
		for _, c := range log.Seen {
			if s.staleContact(c, view.Visible) {
				view.Contacts = append(view.Contacts, c)
			}
		}
		slices.SortFunc(view.Contacts, func(a, b Contact) int { return a.At - b.At })
	}
	return view
}
