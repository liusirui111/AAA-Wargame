package engine

import (
	"errors"
	"math"
)

const (
	startingFunds = 100
	incomePeriod  = 60
	townIncome    = 5
)

// InitFunds 只迁移没有军费字段的旧存档，不追补历史收入，也不覆盖已用尽的余额。
func (s *State) InitFunds() {
	if s.Funds == nil {
		s.Funds = map[string]int{"blue": startingFunds, "red": startingFunds}
	}
}

// 每个整点在当分钟的占领结算后调用一次，城镇分值和中枢身份不影响收入。
func (s *State) accrueFunds() {
	if s.Minute <= 0 || s.Minute%incomePeriod != 0 {
		return
	}
	s.InitFunds()
	for at := range s.Cells {
		c := &s.Cells[at]
		if c.Objective && c.Terrain == "town" && (c.Owner == "blue" || c.Owner == "red") {
			s.Funds[c.Owner] += townIncome
		}
	}
}

func (s *State) validateFunds() error {
	if s.Funds == nil {
		return nil
	}
	blue, hasBlue := s.Funds["blue"]
	red, hasRed := s.Funds["red"]
	if len(s.Funds) != 2 || !hasBlue || !hasRed || blue < 0 || red < 0 {
		return errors.New("Invalid funds")
	}
	if blue <= startingFunds && red <= startingFunds {
		return nil
	}
	// 当前归属不能反推历史收入。每个整点每座城最多给一方发钱，军费不能跨阵营转移。
	towns := 0
	for at := range s.Cells {
		if c := &s.Cells[at]; c.Objective && c.Terrain == "town" {
			towns++
		}
	}
	if towns == 0 || s.Minute < incomePeriod || max(blue, red) > math.MaxInt-towns*townIncome {
		return errors.New("Invalid funds")
	}
	// 分别折算至少需要几笔城镇收入，再求最少整点数，避免时钟乘以收入溢出。
	payments := func(balance int) int {
		return (max(0, balance-startingFunds) + townIncome - 1) / townIncome
	}
	hoursNeeded := (payments(blue) + payments(red) + towns - 1) / towns
	if hoursNeeded > s.Minute/incomePeriod {
		return errors.New("Invalid funds")
	}
	return nil
}

// Reinforce 在所有条件通过后一次扣费并补足指定兵力，不改变组织度、补给或集团军计划。
func (s *State) Reinforce(side, unitID string, amount int) error {
	u, err := s.commanded(side, unitID)
	if u != nil && u.Routed {
		return errors.New("Reinforcement unavailable")
	}
	if err != nil {
		return err
	}
	if u.HP <= 0 || !s.ownsMusterTown(side, u.At) || u.Fighting || u.RegroupUntil > s.Minute ||
		len(u.Path) != 0 || u.Progress != 0 || u.Stance == "withdraw" || u.Stance == "barrage" {
		return errors.New("Reinforcement unavailable")
	}
	if amount <= 0 || amount > 100-u.HP {
		return errors.New("Invalid reinforcement")
	}
	if amount > s.Funds[side] {
		return errors.New("Insufficient funds")
	}
	s.Funds[side] -= amount
	u.HP += amount
	s.reportAt(side, u.At, "%s补充%d点兵力，消耗%d军费。", u.Name, amount, amount)
	return nil
}
