package engine

import (
	"errors"
	"fmt"
	"math"
	"strings"
)

// Settlement 只记录房主对剧本规则的覆盖。省略表示沿用默认，零表示关闭。
type Settlement struct {
	ScoreTarget *int `json:"scoreTarget,omitempty"`
	TimeLimit   *int `json:"timeLimit,omitempty"`
	HoldMinutes *int `json:"holdMinutes,omitempty"`
}

type settlementRules struct {
	scoreTarget int
	timeLimit   int
	holdMinutes int
}

func defaultSettlement(victoryTarget int) settlementRules {
	r := settlementRules{scoreTarget: victoryTarget}
	if victoryTarget == 0 {
		r.holdMinutes = holdToWin
	}
	return r
}

func (options *Settlement) resolve(victoryTarget int) settlementRules {
	r := defaultSettlement(victoryTarget)
	if options != nil {
		if options.ScoreTarget != nil {
			r.scoreTarget = *options.ScoreTarget
		}
		if options.TimeLimit != nil {
			r.timeLimit = *options.TimeLimit
		}
		if options.HoldMinutes != nil {
			r.holdMinutes = *options.HoldMinutes
		}
	}
	return r
}

// 只保留与默认规则不同的值，创建请求和各方快照都不能持有权威状态的指针。
func (options *Settlement) normalized(victoryTarget int) *Settlement {
	if options == nil {
		return nil
	}
	r := options.resolve(victoryTarget)
	defaults := defaultSettlement(victoryTarget)
	if r == defaults {
		return nil
	}
	out := &Settlement{}
	if r.scoreTarget != defaults.scoreTarget {
		out.ScoreTarget = &r.scoreTarget
	}
	if r.timeLimit != 0 {
		out.TimeLimit = &r.timeLimit
	}
	if r.holdMinutes != defaults.holdMinutes {
		out.HoldMinutes = &r.holdMinutes
	}
	return out
}

func (r settlementRules) check(m *Scenario) error {
	// 客户端读写的整分钟必须能无损往返，同时保留引擎计算后续时刻的余量。
	const maxMinutes = min(math.MaxInt-90, 1<<53-1)
	if r.timeLimit < 0 || r.timeLimit > maxMinutes {
		return errors.New("Invalid time limit")
	}
	if r.holdMinutes < 0 || r.holdMinutes > maxMinutes || m.VictoryTarget > 0 && r.holdMinutes != 0 {
		return errors.New("Invalid hold minutes")
	}
	if r.scoreTarget != 0 && r.scoreTarget != m.VictoryTarget {
		total := m.score().total
		if r.scoreTarget <= total/2 || r.scoreTarget > total {
			return errors.New("Invalid score target")
		}
	}
	return nil
}

// CheckSettlement 校验原剧本和创建时的覆盖项，不改变剧本计分模式。
func CheckSettlement(m Scenario, options *Settlement) error {
	if err := Validate(m); err != nil {
		return err
	}
	r := options.resolve(m.VictoryTarget)
	if err := r.check(&m); err != nil {
		return err
	}
	if r.scoreTarget > 0 && r.scoreTarget != m.VictoryTarget {
		// 只在局部副本复用开局占领判定，避免把旧图的分数线写成权重模式。
		return m.validateOpening(r.scoreTarget)
	}
	return nil
}

// NewWithSettlement 供单机与联机创建对局，校验后独立保存生效的覆盖项。
func NewWithSettlement(m Scenario, options *Settlement) (*State, error) {
	if err := CheckSettlement(m, options); err != nil {
		return nil, err
	}
	return newState(m, options), nil
}

func (r settlementRules) leader(m *Scenario) string {
	if r.holdMinutes == 0 {
		return ""
	}
	return m.majority()
}

// 先结算完整战场分钟内的常规胜负。时限只处理其余仍未分出胜负的对局。
func (r settlementRules) battlefieldWinner(s *State) string {
	if winner := s.elimination(); winner != "" {
		return winner
	}
	if r.scoreTarget > 0 || s.VictoryTarget > 0 {
		if winner := s.score().winner(r.scoreTarget); winner != "" {
			return winner
		}
	}
	if r.holdMinutes > 0 && s.HoldMinutes >= r.holdMinutes {
		return s.HoldSide
	}
	return ""
}

func (r settlementRules) reportOpening(s *State) {
	var conditions []string
	if r.scoreTarget > 0 {
		conditions = append(conditions, fmt.Sprintf("控制%d分胜利点", r.scoreTarget))
	}
	if r.holdMinutes > 0 {
		conditions = append(conditions, fmt.Sprintf("连续控制过半据点%d分钟", r.holdMinutes))
	}
	if s.VictoryTarget > 0 && s.score().blueHQ > 0 {
		conditions = append(conditions, "占领敌方全部战略中枢")
	}
	conditions = append(conditions, "全歼敌军")
	message := "推演开始，" + strings.Join(conditions, "或") + "即可获胜。"
	if r.timeLimit > 0 {
		message += fmt.Sprintf("战场时限%d分钟，到时按控制分结算，同分平局。", r.timeLimit)
	}
	s.report("%s", message)
}

func (r settlementRules) expired(minute int) bool {
	return r.timeLimit > 0 && minute >= r.timeLimit
}

func (r settlementRules) outcome(s *State) string {
	if winner := r.battlefieldWinner(s); winner != "" {
		return winner
	}
	if s.Surrendered != "" {
		return opposingSide(s.Surrendered)
	}
	if !r.expired(s.Minute) {
		return ""
	}
	v := s.score()
	switch {
	case v.blue > v.red:
		return "blue"
	case v.red > v.blue:
		return "red"
	default:
		return "draw"
	}
}

// 读档时已经发生的占领可以达到目标，不能把当前归属重新当作开局检查。
func (r settlementRules) checkStored(s *State) error {
	if err := r.check(&s.Scenario); err != nil {
		return err
	}
	if s.Minute < 0 || s.Minute > math.MaxInt-90 || r.timeLimit > 0 && s.Minute > r.timeLimit ||
		s.HoldMinutes < 0 || s.HoldMinutes > r.holdMinutes || s.HoldMinutes > s.Minute ||
		s.HoldSide != r.leader(&s.Scenario) || s.HoldSide == "" && s.HoldMinutes != 0 {
		return errors.New("Invalid clock or objective control")
	}
	if s.Surrendered != "" && (s.VictoryTarget == 0 || s.Surrendered != "blue" && s.Surrendered != "red" ||
		r.battlefieldWinner(s) != "" || r.expired(s.Minute)) {
		return errors.New("Invalid surrender")
	}
	if s.Winner != r.outcome(s) {
		return errors.New("Invalid winner")
	}
	return nil
}
