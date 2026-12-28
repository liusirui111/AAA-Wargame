package engine

import (
	"fmt"
	"math"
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

func newState(m Scenario, options *Settlement) *State {
	m.Cells = slices.Clone(m.Cells)
	m.Units = slices.Clone(m.Units)
	s := &State{Scenario: m, Settlement: options.normalized(m.VictoryTarget)}
	rules := s.Settlement.resolve(s.VictoryTarget)
	s.InitFunds()
	for i := range s.Units {
		s.Units[i].setPath(nil)
		s.Units[i].endStance()
		s.Units[i].ReadyAt = 0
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
	s.addEvent(Event{Minute: s.Minute, Audience: side, At: &at, Text: fmt.Sprintf(format, args...)})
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
	arrivals := s.move(targets)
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
func (s *State) move(targets []int) map[int]bool {
	order := make([]int, 0, len(s.Units))
	for i, u := range s.Units {
		if len(u.Path) > 0 && targets[i] < 0 {
			order = append(order, i)
		}
	}
	if len(order) == 0 {
		return nil
	}
	if len(order) > 1 {
		rank := rand.New(rand.NewPCG(uint64(s.Minute), uint64(len(s.Cells)))).Perm(len(s.Cells))
		slices.SortFunc(order, func(a, b int) int {
			return rank[s.Units[a].At] - rank[s.Units[b].At]
		})
	}
	occupied := s.occupancy()
	arrivals := make(map[int]bool)
	for _, i := range order {
		u := &s.Units[i]
		if occupied[u.Path[0]] != 0 {
			if u.Routed {
				u.setPath(nil)
				u.RoutTo = nil
				continue
			}
			if u.Stance == "withdraw" {
				u.setPath(nil)
				u.endStance()
				s.reportAt(u.Side, u.At, "%s撤退受阻，留在原地。", u.Name)
				continue
			}
			end := u.Path[len(u.Path)-1]
			front := &s.Units[occupied[u.Path[0]]-1]
			known := s.KnownOccupancy(u.Side)
			relief := s.Cells[end].Objective && front.Side == u.Side
			if relief {
				// 出发格本分钟仍占用。前队刚让路时不能因为它先到据点就撤销后队命令。
				if front.At != u.Path[0] {
					continue
				}
				// 同向队列只等更靠前的成员，防止互相等待。阵前只接替交战、溃退或恢复中的部队。
				n := len(front.Path)
				ahead := n > 0 && n < len(u.Path) && front.Path[n-1] == end
				leaving := n > 0 && known[front.Path[0]] == 0
				recovering := front.Disruption > 0 && front.Stance == "" && (n == 0 || leaving)
				changing := front.Fighting || front.Routed || recovering || front.Stance == "withdraw"
				relief = ahead || s.distance(front.At, end) <= 1 && (changing || leaving && front.At != end)
				if front.At == end && relief {
					continue
				}
			}
			if n := occupied[end]; n != 0 && s.Units[n-1].Side == u.Side && !relief {
				u.setPath(nil)
			} else {
				detour := s.route(u, end, known)
				// 以纵队原有的一小时等待上限比较绕行代价，近旁有便道就走便道。
				if relief && s.preferColumn(u, u.Path, detour, 60) {
					continue
				}
				if a := s.unitArmy(u); a != nil && a.marchingMember(u) {
					// 仅保留短时等待的路线。本分钟仍不进入友军占据或刚刚离开的格子。
					if wait, ok := s.columnDelay(a, u, u.Path[0], known); ok && s.preferColumn(u, u.Path, detour, wait) {
						continue
					}
				}
				u.follow(detour)
			}
			if len(u.Path) == 0 {
				u.Waypoints = nil
				s.reportAt(u.Side, u.At, "%s前路受阻，停止行军。", u.Name)
				continue
			}
			if occupied[u.Path[0]] != 0 {
				continue
			}
		}
		next := u.Path[0]
		duration := s.travel(u.Kind, u.At, next)
		elapsed := int(math.Round(u.Progress*float64(duration))) + 1
		if elapsed < duration {
			u.Progress = float64(elapsed) / float64(duration)
			continue
		}
		u.At = next
		occupied[next] = i + 1
		u.follow(u.Path[1:])
		u.Supply = max(0, u.Supply-1)
		arrivals[i] = true
	}
	// 所有单位走完本分钟后再看下一段，避免用尚未更新的友军占位选路。
	for i := range s.Units {
		u := &s.Units[i]
		if arrivals[i] && len(u.Path) == 0 && len(u.Waypoints) > 0 {
			s.nextWaypoint(u)
		}
	}
	return arrivals
}

func (s *State) capture() {
	for _, u := range s.Units {
		c := &s.Cells[u.At]
		if u.Routed || !c.Objective || c.Owner == u.Side {
			continue
		}
		c.Owner = u.Side
		if c.Name != "" {
			s.reportAt("", u.At, "%s占领了%s。", s.sideName(u.Side), c.Name)
		} else {
			s.reportAt("", u.At, "%s占领了第%d号据点。", s.sideName(u.Side), u.At)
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
