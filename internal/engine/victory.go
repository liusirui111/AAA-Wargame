package engine

import "errors"

// Surrender 只接收已经通过房间表决或单机确认的阵营，不允许覆盖战场已产生的终局。
func (s *State) Surrender(side string) error {
	if side != "blue" && side != "red" {
		return errors.New("Invalid side")
	}
	if s.VictoryTarget <= 0 {
		return errors.New("Surrender unavailable")
	}
	if s.Winner != "" || s.outcome() != "" {
		return errors.New("Game over")
	}
	s.Surrendered = side
	s.Winner = opposingSide(side)
	s.report("%s主动投降，%s取得胜利。", s.sideName(side), s.sideName(s.Winner))
	s.UpdateIntel()
	return nil
}

func opposingSide(side string) string {
	if side == "blue" {
		return "red"
	}
	return "blue"
}

func (m *Scenario) sideName(side string) string {
	if m.Theater == "east" {
		if side == "blue" {
			return "俄军"
		}
		return "德奥联军"
	}
	return sideName(side)
}

// 中枢的所属阵营固定，当前控制者由据点归属记录。中立据点只计入总分。
type victoryScore struct {
	total, blue, red  int
	blueHQ, redHQ     int
	blueLost, redLost int
}

func (v *victoryScore) add(c Cell) {
	if !c.Objective {
		return
	}
	points := max(1, c.VP)
	v.total += points
	switch c.Owner {
	case "blue":
		v.blue += points
	case "red":
		v.red += points
	}
	switch c.HQ {
	case "blue":
		v.blueHQ++
		if c.Owner == "red" {
			v.blueLost++
		}
	case "red":
		v.redHQ++
		if c.Owner == "blue" {
			v.redLost++
		}
	}
}

func (m *Scenario) score() victoryScore {
	var v victoryScore
	for i := range m.Cells {
		v.add(m.Cells[i])
	}
	return v
}

// 按开局自动占领后的归属检查分数，不改写调用者的剧本。
func (m *Scenario) validateOpening(target int) error {
	occupants := make(map[int]string, len(m.Units))
	for _, u := range m.Units {
		occupants[u.At] = u.Side
	}
	var initial victoryScore
	for i, c := range m.Cells {
		if !c.Objective {
			continue
		}
		side := occupants[i]
		if c.HQ != "" && (c.HQ != c.Owner || side != "" && side != c.HQ) {
			return errors.New("Invalid headquarters owner")
		}
		if side != "" {
			c.Owner = side
		}
		initial.add(c)
	}
	if initial.winner(target) != "" {
		return errors.New("Scenario starts with a winner")
	}
	return nil
}

// VictoryPoints 返回阵营当前控制的胜利点，收复据点时分数随归属一起转移。
func (m *Scenario) VictoryPoints(side string) int {
	switch side {
	case "blue":
		return m.score().blue
	case "red":
		return m.score().red
	}
	return 0
}

func (v victoryScore) overrun(side string) bool {
	if side == "blue" {
		return v.blueHQ > 0 && v.blueLost == v.blueHQ
	}
	return v.redHQ > 0 && v.redLost == v.redHQ
}

func (v victoryScore) winner(target int) string {
	blue := target > 0 && v.blue >= target || v.overrun("red")
	red := target > 0 && v.red >= target || v.overrun("blue")
	switch {
	case blue && red:
		return "draw"
	case blue:
		return "blue"
	case red:
		return "red"
	}
	return ""
}

// 先区分全歼与据点胜负，避免双方同时达成战役目标时误报为全军覆灭。
func (s *State) reportVictory() {
	if s.elimination() != "" {
		if s.Winner == "draw" {
			s.report("双方部队同时覆灭，战局以平局结束。")
		} else {
			s.report("%s全歼敌军，取得胜利。", s.sideName(s.Winner))
		}
		return
	}
	r := s.Settlement.resolve(s.VictoryTarget)
	v := s.score()
	if v.winner(r.scoreTarget) == "" {
		switch {
		case r.holdMinutes > 0 && s.HoldMinutes >= r.holdMinutes:
			if r.holdMinutes == holdToWin {
				s.report("%s连续控制过半据点两小时，取得胜利。", s.sideName(s.Winner))
			} else {
				s.report("%s连续控制过半据点%d分钟，取得胜利。", s.sideName(s.Winner), r.holdMinutes)
			}
		case s.Winner == "draw":
			s.report("战场时限%d分钟已到，%s与%s各控制%d分，战局以平局结束。", r.timeLimit, s.sideName("blue"), s.sideName("red"), v.blue)
		default:
			s.report("战场时限%d分钟已到，%s控制%d分，%s控制%d分，%s取得胜利。", r.timeLimit, s.sideName("blue"), v.blue, s.sideName("red"), v.red, s.sideName(s.Winner))
		}
		return
	}
	if s.Winner == "draw" {
		if v.overrun("blue") && v.overrun("red") {
			s.report("双方同时占领敌方全部战略中枢，战局以平局结束。")
		} else {
			leader := "blue"
			if v.red >= r.scoreTarget {
				leader = "red"
			}
			s.report("%s胜利点达标，%s同时占领敌方全部战略中枢，战局以平局结束。", s.sideName(leader), s.sideName(opposingSide(leader)))
		}
		return
	}
	loser := opposingSide(s.Winner)
	if v.overrun(loser) {
		s.report("%s占领敌方全部战略中枢，%s被迫投降。", s.sideName(s.Winner), s.sideName(loser))
		return
	}
	s.report("%s控制%d分胜利点，达到%d分目标，取得胜利。", s.sideName(s.Winner), max(v.blue, v.red), r.scoreTarget)
}
