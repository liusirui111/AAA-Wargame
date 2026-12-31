package engine

import (
	"encoding/json"
	"fmt"
	"math/rand/v2"
	"slices"
)

const (
	holdToWin  = 120
	eventLimit = 64
)

// New 从通过校验的剧本开局。剧本可供多个房间复用，不继承旧指令。
func New(m Scenario) *State {
	return newState(m, nil)
}

// 初次投影与读档采用同一统计起点，未开始统计的旧状态不追算历史损失。
func (s *State) casualtyTotals() (Casualties, int) {
	if s.Casualties == (Casualties{}) && len(s.Visible) == 0 {
		return Casualties{Blue: CasualtyCount{tracked: true}, Red: CasualtyCount{tracked: true}}, s.Minute
	}
	return s.Casualties, s.CasualtiesSince
}

// 旧档没有完整战损历史，按读档时的战场分钟起算，不从残兵或截断的战报推测。
// 同一结构也用于读取阵营视图，不能给未公开的一方补出零战损。
func (s *State) UnmarshalJSON(data []byte) error {
	type state State
	type savedCount struct {
		HP    *int `json:"hp"`
		Units *int `json:"units"`
	}
	var saved struct {
		state
		Attrition      json.RawMessage `json:"attritionLosses"`
		AttritionSince json.RawMessage `json:"attritionLossesSince"`

		KindLosses   json.RawMessage         `json:"kindLosses"`
		KindSince    json.RawMessage         `json:"kindLossesSince"`
		Casualties   map[string]savedCount   `json:"casualties"`
		SectorLosses map[string][]savedCount `json:"sectorLosses"`
	}
	if err := json.Unmarshal(data, &saved); err != nil {
		return err
	}
	if saved.Casualties == nil && len(saved.Visible) == 0 {
		if saved.CasualtiesSince != 0 {
			return fmt.Errorf("Missing casualty counts")
		}
		saved.state.Casualties, saved.CasualtiesSince = (*State)(&saved.state).casualtyTotals()
	}
	for side, count := range saved.Casualties {
		if count.HP == nil || count.Units == nil || side != "blue" && side != "red" {
			return fmt.Errorf("Invalid casualty counts")
		}
		*saved.state.Casualties.forSide(side) = CasualtyCount{HP: *count.HP, Units: *count.Units, tracked: true}
	}
	// 使用切片检查原始长度，避免固定数组解码时自动补零或截断。
	if saved.SectorLosses != nil && len(saved.SectorLosses) == 0 {
		return fmt.Errorf("Empty sector losses")
	}
	for side, group := range saved.SectorLosses {
		if (side != "blue" && side != "red") || len(group) != 3 {
			return fmt.Errorf("Invalid sector losses")
		}
		row := saved.state.SectorLosses.forSide(side)
		for i, count := range group {
			if count.HP == nil || count.Units == nil {
				return fmt.Errorf("Incomplete sector losses")
			}
			row[i] = CasualtyCount{HP: *count.HP, Units: *count.Units, tracked: true}
		}
	}
	if saved.SectorLosses == nil && saved.SectorLossesSince != 0 {
		return fmt.Errorf("Missing sector losses")
	}
	// 旧权威存档的总账可以早于分区账。缺失时仅从载入分钟起记，不按现存单位分摊。
	if len(saved.Visible) == 0 && (saved.SectorLosses == nil || saved.Casualties == nil) {
		saved.state.SectorLosses, saved.SectorLossesSince = newSectorLosses(), saved.Minute
	}
	if saved.KindSince != nil {
		if string(saved.KindSince) == "null" || json.Unmarshal(saved.KindSince, &saved.KindLossesSince) != nil || saved.KindLosses == nil {
			return fmt.Errorf("Invalid kind loss start minute")
		}
	}
	if saved.KindLosses != nil {
		var rows map[string][]savedCount
		if err := json.Unmarshal(saved.KindLosses, &rows); err != nil || len(rows) == 0 || (len(saved.Visible) == 0 && len(rows) != 2) {
			return fmt.Errorf("Invalid kind loss rows")
		}
		for side, group := range rows {
			if (side != "blue" && side != "red") || len(group) != 3 {
				return fmt.Errorf("Invalid kind losses")
			}
			row := saved.state.KindLosses.forSide(side)
			for i, c := range group {
				if c.HP == nil || c.Units == nil || *c.Units < 0 || *c.HP < *c.Units {
					return fmt.Errorf("Invalid kind loss counts")
				}
				row[i] = CasualtyCount{HP: *c.HP, Units: *c.Units, tracked: true}
			}
		}
	}
	// 旧档缺少总账或兵种账时，从本分钟开始记录；裁剪视图不得补齐隐藏行。
	if len(saved.Visible) == 0 && (saved.KindLosses == nil || saved.Casualties == nil) {
		saved.state.KindLosses, saved.KindLossesSince = newSectorLosses(), saved.Minute
	}
	if err := (*State)(&saved.state).restoreAttrition(saved.Attrition, saved.AttritionSince); err != nil {
		return err
	}
	*s = State(saved.state)
	return nil
}

func (c *Casualties) forSide(side string) *CasualtyCount {
	if side == "blue" {
		return &c.Blue
	}
	return &c.Red
}

func newState(m Scenario, options *Settlement) *State {
	m.Cells = slices.Clone(m.Cells)
	m.Units = slices.Clone(m.Units)
	s := &State{Scenario: m, Settlement: options.normalized(m.VictoryTarget)}
	s.Casualties, s.CasualtiesSince = s.casualtyTotals()
	if s.NationsEnabled() {
		s.NationLosses = map[string]CasualtyCount{"germany": {}, "austria": {}, "russia": {}}
	}
	s.AttritionLosses = newAttritionLosses()
	s.SectorLosses = newSectorLosses()
	s.KindLosses = newSectorLosses()
	rules := s.Settlement.resolve(s.VictoryTarget)
	s.InitFunds()
	for i := range s.Units {
		s.Units[i].setPath(nil)
		s.Units[i].endStance()
		s.Units[i].ReadyAt = 0
		// 仅新对局默认开启双方炮兵自动炮击，读档沿用各部队的开关。
		s.Units[i].AutoBarrage = s.Units[i].Kind == "artillery"
	}
	if s.Settlement != nil {
		rules.reportOpening(s)
	} else if s.VictoryTarget > 0 {
		if s.score().blueHQ > 0 {
			s.report("推演开始，控制%d分胜利点、占领敌方全部战略中枢或全歼敌军即可获胜。", s.VictoryTarget)
		} else {
			s.report("推演开始，控制%d分胜利点或全歼敌军即可获胜。", s.VictoryTarget)
		}
	} else {
		s.report("推演开始，连续控制过半据点两小时或全歼敌军即可获胜。")
	}
	s.capture()
	s.HoldSide = rules.leader(&s.Scenario)
	s.supplyLines()
	s.refreshObservation()
	return s
}

func (s *State) report(format string, args ...any) {
	s.reportSide("", format, args...)
}

func (s *State) reportSide(side, format string, args ...any) {
	s.addEvent(Event{Minute: s.Minute, Audience: side, Text: fmt.Sprintf(format, args...)})
}

func (s *State) reportAt(side string, at int, format string, args ...any) {
	s.reportCategoryAt(side, at, "", format, args...)
}

func (s *State) reportCategoryAt(side string, at int, category, format string, args ...any) {
	s.addEvent(Event{Minute: s.Minute, Audience: side, Category: category, At: &at, Text: fmt.Sprintf(format, args...)})
}

// 各阵营和全局公告独立保留，敌方私有消息不能挤掉己方历史战报。
func (s *State) addEvent(event Event) {
	count := 0
	for i := len(s.Events) - 1; i >= 0; i-- {
		if s.Events[i].Audience == event.Audience {
			count++
			if count == eventLimit {
				s.Events = slices.Delete(s.Events, i, i+1)
				break
			}
		}
	}
	s.Events = append(s.Events, event)
}

func sideName(side string) string {
	if side == "blue" {
		return "协约国"
	}
	return "同盟国"
}

// Step 只推进一个完整的游戏分钟，暂停和倍速由调用方控制。
func (s *State) Step(aiSide string) {
	if s.Winner != "" {
		return
	}
	targets := s.contacts()
	if aiSide != "" && s.Minute%10 == 0 {
		s.plan(aiSide, targets)
		targets = s.contacts()
	}
	if s.prepareAutoBarrages(targets) {
		targets = s.contacts()
	}
	s.Minute++
	arrivals, clocks := s.move(targets)
	impact := s.advanceStances()
	beforeCombat := len(s.Units)
	if s.Minute%5 == 0 || impact {
		targets = s.contacts()
		if s.Minute%5 == 0 {
			s.supplyLines()
		}
		s.battle(targets, arrivals)
		if len(s.Armies) > 0 && len(s.Units) != beforeCombat {
			s.pruneArmies()
		}
	}
	for i := range s.Units {
		u := &s.Units[i]
		if u.Stance == "withdraw" && u.Until <= s.Minute {
			u.endStance()
		}
	}
	s.finishRegroup()
	s.capture()
	s.accrueFunds()
	afterCombat := len(s.Units)
	s.resolveMusters()
	s.routeBrokenUnits()
	// 仅在跨格、占领或减员改变连通性时，需要在本分钟末再次搜索补给线。
	// 同一分钟的增援和阵亡可能抵消人数变化，需要分别比较。
	if len(arrivals) > 0 || afterCombat != beforeCombat || len(s.Units) != afterCombat {
		s.supplyLines()
		s.reconcileMarch(clocks)
	}
	s.updateControl()
	s.Winner = s.outcome()
	switch s.Winner {
	case "":
		s.contacts()
		if len(s.Armies) > 0 && s.Minute%5 == 0 {
			for i := range s.Armies {
				a := &s.Armies[i]
				if !a.Paused && a.Mode != "idle" {
					s.advanceStage(a)
					s.deployArmy(a)
				}
			}
			s.contacts()
		}
	default:
		s.reportVictory()
	}
	s.UpdateIntel()
}

// 出发格到本分钟结束仍视为占用。旧规则为同分钟抵达同一空格时，按剧本顺序先到先占。
// 逐分钟打乱出发格顺序。雾中敌军的增减不影响其他单位的抢格次序，读档仍可复现。
func (s *State) move(targets []int) (map[int]bool, []marchClock) {
	order := make([]int, 0, len(s.Units))
	for i, u := range s.Units {
		if len(u.Path) > 0 && targets[i] < 0 {
			order = append(order, i)
		}
	}
	if len(order) == 0 {
		return nil, nil
	}
	if len(order) > 1 {
		rank := rand.New(rand.NewPCG(uint64(s.Minute), uint64(len(s.Cells)))).Perm(len(s.Cells))
		slices.SortFunc(order, func(a, b int) int {
			return rank[s.Units[a].At] - rank[s.Units[b].At]
		})
	}
	occupied := s.occupancy()
	arrivals := make(map[int]bool)
	claimed := make(map[int]int)
	clocks := make([]marchClock, 0, len(order))
	s.giveWay(order, occupied, targets)
	for _, i := range order {
		u := &s.Units[i]
		retreat := u.Routed || u.Stance == "withdraw"
		if retreat && (occupied[u.Path[0]] != 0 || claimed[u.Path[0]] != 0) {
			u.setPath(nil)
			if u.Routed {
				u.RoutTo = nil
			} else {
				u.endStance()
				s.reportAt(u.Side, u.At, "%s撤退受阻，留在原地。", u.Name)
			}
			continue
		}
		// 出发格本分钟仍占用。前队刚让路时不能因为它先到据点就撤销后队命令。
		leg := s.marchLeg(u, occupied)
		// 等待接替的队伍也可能有已走时间，前面的友军离开时同样要换算。
		if !retreat {
			clocks = append(clocks, marchClock{u.ID, leg})
		}
		credit := u.TransitCredit
		u.TransitCredit = 0
		next := leg.path[len(leg.path)-1]
		if n := occupied[next]; n != 0 {
			front := &s.Units[n-1]
			if next == u.Path[len(u.Path)-1] {
				// 同向队列只等更靠前的成员，防止互相等待。阵前只接替交战、溃退或恢复中的部队。
				if front.Side == u.Side && front.At == next {
					if s.passingAlly(n-1, targets) {
						// 允许后队接近前队，但不能在让路当分钟进入出发格。
						if !s.Cells[next].Objective || front.Disruption == 0 {
							u.Progress = float64(min(leg.paid(u.Progress)+1, leg.minutes)) / float64(leg.minutes)
						}
					} else if !s.waitForRelief(front) {
						s.haltMarch(u)
					}
				}
				continue
			}
			// 借道只能到第一处空格。出口出现敌军时，按当前目视重新寻路。
			known := s.KnownOccupancy(u.Side)
			if known[next] == 0 {
				continue
			}
			path := s.route(u, u.Path[len(u.Path)-1], known)
			if len(path) == 0 {
				s.haltMarch(u)
				continue
			}
			// 本轮有人已抵达新格，改道仍用本分钟开始时的占位换算旧进度。
			credit = 0
			u.follow(path)
			s.rebaseMarch(u, leg, occupied)
			leg = s.marchLeg(u, occupied)
			clocks[len(clocks)-1].leg = leg
			next = leg.path[len(leg.path)-1]
			if occupied[next] != 0 {
				continue
			}
		}
		elapsed := leg.paid(u.Progress) + credit + 1
		if n := claimed[next]; n != 0 {
			// 仅保留短时等待的路线。本分钟仍不进入友军占据或刚刚离开的格子。
			if len(leg.path) == len(u.Path) && s.Units[n-1].Side == u.Side && !s.passingAlly(n-1, targets) && !s.waitForRelief(&s.Units[n-1]) {
				s.haltMarch(u)
				continue
			}
			elapsed = min(elapsed, leg.minutes)
		} else if elapsed >= leg.minutes {
			u.At = next
			claimed[next] = i + 1
			u.follow(u.Path[len(leg.path):])
			u.Supply = max(0, u.Supply-len(leg.path))
			arrivals[i] = true
			// 让路当分钟不能抢入出发格。下一分钟安全落脚后，只将已走时间用于原路。
			// 没有余量且下一格仍有驻军时，本分钟只完成落脚，不提前开始下一段借道。
			if !retreat && elapsed > leg.minutes && len(u.Path) > 0 && (credit > 0 || occupied[u.Path[0]] == 0) {
				clocks[len(clocks)-1].leg = s.continueTransit(u, i, elapsed-leg.minutes, occupied, claimed)
			}
			continue
		}
		u.Progress = float64(elapsed) / float64(leg.minutes)
	}
	// 所有单位走完本分钟后再看下一段，避免用尚未更新的友军占位选路。
	for i := range s.Units {
		u := &s.Units[i]
		if arrivals[i] && len(u.Path) == 0 && len(u.Waypoints) > 0 {
			s.nextWaypoint(u)
		}
	}
	return arrivals, clocks
}

func (s *State) capture() {
	for _, u := range s.Units {
		c := &s.Cells[u.At]
		if u.Routed || !c.Objective || c.Owner == u.Side {
			continue
		}
		c.Owner = u.Side
		c.Nation = u.Nation
		if c.Name != "" {
			s.reportCategoryAt("", u.At, eventObjective, "%s占领了%s。", s.sideName(u.Side), c.Name)
		} else {
			s.reportCategoryAt("", u.At, eventObjective, "%s占领了第%d号据点。", s.sideName(u.Side), u.At)
		}
	}
}

func (m *Scenario) majority() string {
	if m.VictoryTarget > 0 {
		return ""
	}
	var total, blue, red int
	for _, c := range m.Cells {
		if !c.Objective {
			continue
		}
		total++
		switch c.Owner {
		case "blue":
			blue++
		case "red":
			red++
		}
	}
	if blue*2 > total {
		return "blue"
	}
	if red*2 > total {
		return "red"
	}
	return ""
}

func (s *State) updateControl() {
	if s.Settlement.resolve(s.VictoryTarget).holdMinutes == 0 {
		return
	}
	leader := s.majority()
	if leader != s.HoldSide {
		if s.HoldSide != "" {
			s.report("%s失去多数据点，连续控制计时中断。", sideName(s.HoldSide))
		}
		s.HoldSide, s.HoldMinutes = leader, 0
		if leader != "" {
			s.report("%s控制过半据点，开始计时。", sideName(leader))
		}
	} else if leader != "" {
		s.HoldMinutes++
	}
}

// 先判定全歼与同归于尽，再判定控制时间。
func (s *State) outcome() string {
	return s.Settlement.resolve(s.VictoryTarget).outcome(s)
}

func (m *Scenario) elimination() string {
	var blue, red bool
	for _, u := range m.Units {
		blue = blue || u.Side == "blue"
		red = red || u.Side == "red"
	}
	switch {
	case !blue && !red:
		return "draw"
	case !red:
		return "blue"
	case !blue:
		return "red"
	default:
		return ""
	}
}
