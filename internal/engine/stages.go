package engine

import "slices"

func (a *Army) currentLine() []int {
	if a.Mode == "attack" {
		return a.Offensive
	}
	return a.Front
}

// 玩家主动切换和自动推进共用入口。只撤销旧分工，手操、脱离和重整由部署器保留。
func (s *State) startNextStage(a *Army, reason string) {
	next := a.Queue[0]
	a.Queue = a.Queue[1:]
	if len(a.Queue) == 0 {
		a.Queue = nil
	}
	label := "进攻"
	if next.Mode == "defend" {
		label = "防守"
		a.Front, a.Offensive = next.Line, nil
	} else {
		a.Front, a.Offensive = a.currentLine(), next.Line
	}
	a.Mode, a.Targets = next.Mode, nil
	s.reportSide(a.Side, "第%d集团军进入下一阶段，执行%s计划（%s）。", a.ID, label, reason)
}

// 每轮部署前最多推进一步。是否站稳只看己方实兵、公开据点和当前可见占位。
func (s *State) advanceStage(a *Army) {
	if len(a.Queue) == 0 || a.Paused || a.Mode == "idle" || s.Winner != "" {
		return
	}
	if s.stageProgress(a, s.KnownOccupancy(a.Side)).Reason == "ready" {
		s.startNextStage(a, "达成条件，自动切换")
	}
}

func (s *State) stageProgress(a *Army, known []int) StageProgress {
	line := a.currentLine()
	var p StageProgress
	full := true
	for _, at := range line {
		if !s.passable(at) {
			continue
		}
		if c := s.Cells[at]; c.Objective && c.Owner != a.Side && p.Reason == "" {
			p.Reason, p.At = "objective", &at
		}
		if known[at] == 0 {
			full = false
			continue
		}
		u := &s.Units[known[at]-1]
		if u.Side != a.Side || u.Kind != "artillery" && u.Fighting {
			full = false
			if p.Reason == "" {
				p.Reason, p.At = "contact", &at
			}
			continue
		}
		if u.Routed || u.Kind == "artillery" || len(u.Path) > 0 || u.Stance == "withdraw" || u.RegroupUntil > s.Minute {
			full = false
		}
	}

	// 炮兵在后方支援，不计入分母，也不能凭自身就位触发换线。
	available, ready := 0, 0
	anchored := false
	var reserves []int
	for i := range s.Units {
		u := &s.Units[i]
		if u.Routed || u.Side != a.Side || u.Kind == "artillery" || u.Stance == "withdraw" || u.RegroupUntil > s.Minute ||
			!slices.Contains(a.Members, u.ID) || slices.Contains(a.Manual, u.ID) {
			continue
		}
		available++
		if u.Fighting || len(u.Path) != 0 {
			continue
		}
		if slices.Contains(line, u.At) {
			anchored = true
			ready++
			continue
		}
		// 狭窄桥头可由友军把守。本军必须实到紧邻的预备阵位，不能仅凭友军占线换令。
		if at, ok := a.Targets[u.ID]; !ok || at != u.At {
			continue
		}
		depth := len(s.Cells)
		for _, at := range line {
			if s.passable(at) {
				depth = min(depth, s.distance(u.At, at))
			}
		}
		if depth == 1 {
			ready++
			anchored = anchored || full
		} else if full {
			reserves = append(reserves, depth)
		}
	}
	// 单格桥头第一圈仅六个邻格；满线时允许大编队分层集结，远处原地待命仍不算到位。
	for _, depth := range reserves {
		if depth <= 1+available/7 {
			ready++
		}
	}
	p.Ready, p.Need = ready, available/2+1
	switch {
	case a.Paused:
		p.Reason, p.At = "paused", nil
	case available == 0:
		p.Reason, p.At = "unavailable", nil
	case p.Reason != "":
		// 先排除本段线上未控制的据点或尚在争夺的格子。
	case !anchored:
		p.Reason = "anchor"
	case p.Ready < p.Need:
		p.Reason = "assembly"
	default:
		p.Reason = "ready"
	}
	return p
}
