package engine

import (
	"errors"
	"slices"
)

// 在同一条军令内比对完整原线并修改端点，过期请求不得覆盖队友的新防线。
func (s *State) editFront(a *Army, cmd ArmyOrder) error {
	if a == nil {
		return errors.New("Army not found")
	}
	if cmd.UnitIDs != nil || cmd.General != 0 {
		return errors.New("Invalid army order")
	}
	if a.Mode != "defend" {
		return errors.New("No active plan")
	}
	base, line := cmd.BaseLine, cmd.Line
	if len(base) == 0 || len(base) > 96 {
		return errors.New("Invalid line")
	}
	if !slices.Equal(base, a.Front) {
		return errors.New("Front changed")
	}
	if !s.validStoredLine(line) {
		return errors.New("Invalid line")
	}
	// 旧线可跨河，新增的那个端点必须能驻军。缩短后仍须至少有一格能通行。
	switch len(line) - len(base) {
	case 1:
		if !(slices.Equal(line[1:], base) && s.passable(line[0]) ||
			slices.Equal(line[:len(base)], base) && s.passable(line[len(base)])) {
			return errors.New("Invalid line")
		}
	case -1:
		if !slices.Equal(base[1:], line) && !slices.Equal(base[:len(line)], line) {
			return errors.New("Invalid line")
		}
	default:
		return errors.New("Invalid line")
	}
	a.Front = slices.Clone(line)
	if !a.Paused {
		s.adjustFrontDeployment(a, base)
	}
	return nil
}

// 新增端点只动用空闲部队和预备队，缩短时只重排失去原阵位的部队。
// 其他成员继续占用现有驻地和行军终点，不参与本轮选位。
func (s *State) adjustFrontDeployment(a *Army, base []int) {
	work := *a
	work.Members = nil
	growing := len(a.Front) > len(base)
	for _, id := range a.Members {
		if slices.Contains(a.Manual, id) {
			continue
		}
		at, assigned := a.Targets[id]
		wasDefender := assigned && slices.Contains(base, at)
		if growing && wasDefender {
			continue
		}
		if !growing {
			if !wasDefender || slices.Contains(a.Front, at) {
				continue
			}
			a.removeTarget(id)
		}
		u, err := s.commanded(a.Side, id)
		if err != nil || u.RegroupUntil > s.Minute || u.Stance != "" {
			continue
		}
		if !growing {
			u.setPath(nil)
		}
		if !u.Fighting {
			work.Members = append(work.Members, id)
		}
	}
	if len(work.Members) == 0 {
		return
	}
	work.Targets = a.Targets
	s.deployArmy(&work)
	for _, id := range work.Members {
		a.removeTarget(id)
		if at, ok := work.Targets[id]; ok {
			if a.Targets == nil {
				a.Targets = make(map[string]int)
			}
			a.Targets[id] = at
		}
	}
}
