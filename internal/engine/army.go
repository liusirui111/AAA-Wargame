package engine

import (
	"errors"
	"slices"
)

func (s *State) armySlot(side string, id int) *Army {
	for i := range s.Armies {
		a := &s.Armies[i]
		if a.Side == side && a.ID == id {
			return a
		}
	}
	return nil
}

func (s *State) unitArmy(u *Unit) *Army {
	for i := range s.Armies {
		a := &s.Armies[i]
		if a.Side == u.Side && slices.Contains(a.Members, u.ID) {
			return a
		}
	}
	return nil
}

// 单兵命令通过校验并生效后再交给玩家接管，防止无效命令打断计划。
func (s *State) takeManualControl(u *Unit) {
	a := s.unitArmy(u)
	if a == nil || a.Mode == "idle" || slices.Contains(a.Manual, u.ID) {
		return
	}
	a.Manual = append(a.Manual, u.ID)
	a.removeTarget(u.ID)
}

// 先核对整批成员，不区分敌军编号和不存在的编号。
func (s *State) checkArmyOrder(side string, a *Army, cmd ArmyOrder) error {
	if cmd.Action != "appoint" && cmd.General != 0 {
		return errors.New("Invalid army order")
	}
	queuing := cmd.Action == "queue-attack" || cmd.Action == "queue-defend"
	drawing := cmd.Action == "attack" || cmd.Action == "defend" || queuing
	if !drawing && cmd.Action != "focus-fire" && len(cmd.Line) > 0 {
		return errors.New("Invalid army order")
	}
	switch cmd.Action {
	case "focus-fire", "clear-focus":
		if a == nil || len(cmd.UnitIDs) > 0 {
			return errors.New("Invalid army order")
		}
		if cmd.Action == "focus-fire" && (len(cmd.Line) != 1 || !s.canFocus(a, cmd.Line[0], s.Vision(side))) {
			return errors.New("Focus target unavailable")
		}
		return nil
	case "queue-attack", "queue-defend", "undo-stage", "next-stage":
		if len(cmd.UnitIDs) != 0 {
			return errors.New("Invalid army order")
		}
		if a == nil || a.Mode == "idle" {
			return errors.New("No active plan")
		}
		if queuing {
			if !s.validStoredLine(cmd.Line) {
				return errors.New("Invalid line")
			}
			if len(a.Queue) >= 3 {
				return errors.New("Stage queue full")
			}
			return nil
		}
		if cmd.Action == "next-stage" && a.Paused {
			return errors.New("Plan is paused")
		}
		if len(a.Queue) == 0 {
			return errors.New("No queued stage")
		}
		return nil
	case "doctrine-balanced", "doctrine-assault", "doctrine-careful":
		if a == nil || len(cmd.UnitIDs) != 0 {
			return errors.New("Invalid army order")
		}
		return nil
	case "form":
		if a != nil {
			return errors.New("Army slot occupied")
		}
	case "attack", "defend":
		if !s.validStoredLine(cmd.Line) {
			return errors.New("Invalid line")
		}
		if a != nil && len(cmd.UnitIDs) != 0 {
			return errors.New("Army slot occupied")
		}
		if a == nil && len(cmd.UnitIDs) == 0 {
			return errors.New("Army not found")
		}
	case "assign", "remove", "disband", "appoint", "pause", "resume", "clear", "fire-on", "fire-off":
		if a == nil {
			return errors.New("Army not found")
		}
	default:
		return errors.New("Invalid army order")
	}
	if cmd.Action == "appoint" && (cmd.General < 0 || cmd.General > 3) {
		return errors.New("Invalid general")
	}
	if (cmd.Action == "pause" || cmd.Action == "resume" || cmd.Action == "clear") && a.Mode == "idle" {
		return errors.New("No active plan")
	}
	needsMembers := a == nil || cmd.Action == "assign" || cmd.Action == "remove"
	if needsMembers != (len(cmd.UnitIDs) > 0) || len(cmd.UnitIDs) > 64 {
		return errors.New("Invalid army members")
	}
	seen := make(map[string]bool, len(cmd.UnitIDs))
	for _, id := range cmd.UnitIDs {
		if _, err := s.commanded(side, id); err != nil || seen[id] || cmd.Action == "remove" && !slices.Contains(a.Members, id) {
			return errors.New("Invalid army members")
		}
		seen[id] = true
	}
	return nil
}

// 下令前验证全部参数。后续操作只修改已核准的成员和槽位。
func (s *State) CommandArmy(side string, cmd ArmyOrder) error {
	if s.Winner != "" {
		return errors.New("Game over")
	}
	if side != "blue" && side != "red" {
		return errors.New("Invalid army")
	}
	if cmd.Action == "organize" {
		return s.organizeSectors(side, cmd)
	}
	// 临时选区先完整校验，再统一切换火力，不修改所属集团军。
	if cmd.ArmyID == 0 && (cmd.Action == "fire-on" || cmd.Action == "fire-off") {
		if cmd.General != 0 || len(cmd.Line) > 0 {
			return errors.New("Invalid army order")
		}
		if len(cmd.UnitIDs) == 0 || len(cmd.UnitIDs) > 64 {
			return errors.New("Invalid army members")
		}
		guns := make(map[*Unit]bool, len(cmd.UnitIDs))
		for _, id := range cmd.UnitIDs {
			u, err := s.commanded(side, id)
			if err != nil || guns[u] {
				return errors.New("Invalid army members")
			}
			if u.Kind != "artillery" {
				return errors.New("Wrong unit kind")
			}
			guns[u] = true
		}
		for gun := range guns {
			gun.setAutoBarrage(cmd.Action == "fire-on")
		}
		s.refreshObservation()
		return nil
	}
	if cmd.ArmyID < 1 || cmd.ArmyID > 8 {
		return errors.New("Invalid army")
	}
	a := s.armySlot(side, cmd.ArmyID)
	if err := s.checkArmyOrder(side, a, cmd); err != nil {
		return err
	}
	if a == nil {
		s.Armies = append(s.Armies, Army{Side: side, ID: cmd.ArmyID, Mode: "idle"})
		a = &s.Armies[len(s.Armies)-1]
	}
	switch cmd.Action {
	case "focus-fire", "clear-focus":
		a.FireAt = nil
		if cmd.Action == "focus-fire" {
			at := cmd.Line[0]
			a.FireAt = &at
			s.reportAt(side, at, "第%d集团军优先集火此处。", a.ID)
		}
		s.refreshObservation()
		return nil
	case "queue-attack", "queue-defend":
		mode := "attack"
		if cmd.Action == "queue-defend" {
			mode = "defend"
		}
		a.Queue = append(a.Queue, ArmyStage{Mode: mode, Line: slices.Clone(cmd.Line)})
		return nil
	case "undo-stage":
		a.Queue = slices.Delete(a.Queue, len(a.Queue)-1, len(a.Queue))
		if len(a.Queue) == 0 {
			a.Queue = nil
		}
		return nil
	case "next-stage":
		s.startNextStage(a)
	case "doctrine-balanced":
		a.Doctrine = ""
		return nil
	case "doctrine-assault":
		a.Doctrine = "assault"
		return nil
	case "doctrine-careful":
		a.Doctrine = "careful"
		return nil
	case "fire-on", "fire-off":
		found := false
		for _, id := range a.Members {
			u, _ := s.commanded(side, id)
			if u.Kind == "artillery" && !u.Routed {
				u.setAutoBarrage(cmd.Action == "fire-on")
				found = true
			}
		}
		if !found {
			return errors.New("Wrong unit kind")
		}
		s.refreshObservation()
		return nil
	case "appoint":
		return s.appointArmy(a, cmd.General)
	case "remove", "disband":
		ids := cmd.UnitIDs
		if cmd.Action == "disband" {
			ids = a.Members
		}
		for _, id := range slices.Clone(ids) {
			u, _ := s.commanded(side, id)
			detachMember(a, u)
		}
	case "pause", "clear":
		for _, id := range a.Members {
			u, _ := s.commanded(side, id)
			if !u.Routed && u.Stance != "withdraw" && u.RegroupUntil <= s.Minute {
				u.setPath(nil)
			}
		}
		a.Paused = cmd.Action == "pause"
		a.Targets = nil
		if !a.Paused {
			a.FireAt = nil
			a.Queue = nil
			a.Front, a.Offensive, a.Manual, a.Mode = nil, nil, nil, "idle"
		}
	case "resume":
		a.Manual, a.Paused = nil, false
	case "form", "assign", "attack", "defend":
		for _, id := range slices.Clone(cmd.UnitIDs) {
			u, _ := s.commanded(side, id)
			old := s.unitArmy(u)
			if old == a {
				continue
			}
			if old != nil {
				detachMember(old, u)
			}
			a.Members = append(a.Members, id)
			u.General = a.General
		}
		if cmd.Action == "attack" || cmd.Action == "defend" {
			a.Queue = nil
			a.Mode, a.Paused, a.Manual, a.Targets = cmd.Action, false, nil, nil
			if cmd.Action == "defend" {
				a.Front, a.Offensive = slices.Clone(cmd.Line), nil
			} else {
				a.Offensive = slices.Clone(cmd.Line)
			}
		}
	}
	if len(a.Members) > 0 && !a.Paused && a.Mode != "idle" {
		s.deployArmy(a)
	}
	s.dropEmptyArmies()
	s.refreshObservation()
	return nil
}

// 以当前驻地分区，三军一次成编。队友已完成编制或任命时保留其决定。
func (s *State) organizeSectors(side string, cmd ArmyOrder) error {
	if cmd.ArmyID != 0 || cmd.General != 0 || len(cmd.UnitIDs) != 0 || len(cmd.Line) != 0 {
		return errors.New("Invalid army order")
	}
	for _, a := range s.Armies {
		if a.Side == side {
			return errors.New("Already organized")
		}
	}
	var sectors [3][]string
	for _, u := range s.Units {
		if u.Side != side {
			continue
		}
		if u.General != 0 {
			return errors.New("Already organized")
		}
		i := (u.At % s.Width) * 3 / s.Width
		if s.Theater == "east" {
			i = (u.At / s.Width) * 3 / s.Height
		}
		sectors[i] = append(sectors[i], u.ID)
	}
	for i, members := range sectors {
		if len(members) != 0 {
			s.Armies = append(s.Armies, Army{ID: i + 1, Side: side, Members: members, Mode: "idle"})
		}
	}
	return nil
}

func (a *Army) forget(id string) {
	match := func(member string) bool { return member == id }
	a.Members = slices.DeleteFunc(a.Members, match)
	a.Manual = slices.DeleteFunc(a.Manual, match)
	if len(a.Manual) == 0 {
		a.Manual = nil
	}
	a.removeTarget(id)
}

func (a *Army) removeTarget(id string) {
	delete(a.Targets, id)
	if len(a.Targets) == 0 {
		a.Targets = nil
	}
}

func detachMember(a *Army, u *Unit) {
	if !u.Routed && a.Mode != "idle" && !slices.Contains(a.Manual, u.ID) && u.Stance != "withdraw" {
		u.setPath(nil)
	}
	u.General = 0
	a.forget(u.ID)
}

func (s *State) dropEmptyArmies() {
	s.Armies = slices.DeleteFunc(s.Armies, func(a Army) bool { return len(a.Members) == 0 })
	if len(s.Armies) == 0 {
		s.Armies = nil
	}
}

// 先清理阵亡成员，再处理增援，以免新兵继承已撤销的计划。
func (s *State) pruneArmies() {
	alive := make(map[string]bool, len(s.Units))
	for _, u := range s.Units {
		alive[u.ID] = true
	}
	for i := range s.Armies {
		a := &s.Armies[i]
		for j := len(a.Members) - 1; j >= 0; j-- {
			if id := a.Members[j]; !alive[id] {
				a.forget(id)
			}
		}
	}
	s.dropEmptyArmies()
}
