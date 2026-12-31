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
	case "join-free", "return-unit":
		if a == nil || len(a.Members) == 0 {
			return errors.New("Army not found")
		}
		if cmd.Action == "return-unit" && a.Mode == "idle" {
			return errors.New("No active plan")
		}
		if len(cmd.UnitIDs) != 1 {
			return errors.New("Invalid army members")
		}
		id := cmd.UnitIDs[0]
		if cmd.Action == "return-unit" && (!slices.Contains(a.Members, id) || !slices.Contains(a.Manual, id)) {
			return errors.New("Invalid army members")
		}
		u, err := s.commanded(side, id)
		if cmd.Action == "join-free" && (u == nil || s.unitArmy(u) != nil) {
			return errors.New("Invalid army members")
		}
		if err != nil {
			return err
		}
		if u.RegroupUntil > s.Minute {
			return errors.New("Unit regrouping")
		}
		if u.Stance == "withdraw" {
			return errors.New("Unit withdrawing")
		}
		return nil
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
	case "assign", "remove", "disband", "appoint", "pause", "resume", "clear", "fire-on", "fire-off",
		"sector-0", "sector-1", "sector-2", "sector-3":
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
	if cmd.Action != "edit-front" && cmd.BaseLine != nil {
		return errors.New("Invalid army order")
	}
	if cmd.Action == "organize" || cmd.Action == "sector-pause" || cmd.Action == "sector-resume" {
		if s.NationsEnabled() != (cmd.Nation != "") || cmd.Nation != "" && nationSide(cmd.Nation) != side {
			return errors.New("Not your nation")
		}
	}
	if cmd.Action == "organize" {
		return s.organizeSectors(side, cmd)
	}
	if cmd.Action == "sector-pause" || cmd.Action == "sector-resume" {
		return s.commandSector(side, cmd)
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
	if cmd.Action == "edit-front" {
		return s.editFront(a, cmd)
	}
	if err := s.checkArmyOrder(side, a, cmd); err != nil {
		return err
	}
	if a == nil {
		s.Armies = append(s.Armies, Army{Side: side, ID: cmd.ArmyID, Mode: "idle"})
		a = &s.Armies[len(s.Armies)-1]
	}
	switch cmd.Action {
	case "join-free", "return-unit":
		u, _ := s.commanded(side, cmd.UnitIDs[0])
		if cmd.Action == "join-free" {
			// 接收增援不走转隶流程。已有行军或战术先由玩家接管，无计划时沿用原命令。
			a.Members = append(a.Members, u.ID)
			u.General = a.General
			if a.Mode == "idle" {
				return nil
			}
			if len(u.Path) != 0 || len(u.Waypoints) != 0 || u.Stance != "" {
				a.Manual = append(a.Manual, u.ID)
				return nil
			}
		} else {
			u.setPath(nil)
			a.releaseManual(u.ID)
		}
		if !a.Paused {
			// 仅为归队者分配阵位，其余成员的驻地和行军终点仍按友军占位处理。
			single := *a
			single.Members, single.Manual, single.Targets = cmd.UnitIDs, nil, nil
			s.deployArmy(&single)
			if at, ok := single.Targets[u.ID]; ok {
				if a.Targets == nil {
					a.Targets = make(map[string]int)
				}
				a.Targets[u.ID] = at
			}
			if cmd.Action == "return-unit" {
				s.refreshObservation()
			}
		}
		return nil
	case "sector-0", "sector-1", "sector-2", "sector-3":
		// 改隶只改变指挥归属，不重画图线或重排行军路线。
		a.Sector = int(cmd.Action[len("sector-")] - '0')
		return nil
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
		s.startNextStage(a, "手动切换")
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
		s.stopArmyPaths(a, false)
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

func (s *State) stopArmyPaths(a *Army, keepManual bool) {
	for _, id := range a.Members {
		if keepManual && slices.Contains(a.Manual, id) {
			continue
		}
		u, _ := s.commanded(a.Side, id)
		if !u.Routed && u.Stance != "withdraw" && u.RegroupUntil <= s.Minute {
			u.setPath(nil)
		}
	}
}

// 集团军随成员归属，混编或缺员的异常记录不能让任一国家接管整军。
func (s *State) ArmyBelongsTo(a *Army, nation string) bool {
	if nation == "" {
		return !s.NationsEnabled()
	}
	if nationSide(nation) != a.Side || len(a.Members) == 0 {
		return false
	}
	for _, id := range a.Members {
		u, _ := s.commanded(a.Side, id)
		if u == nil || u.Nation != nation {
			return false
		}
	}
	return true
}

// 战区命令使用战区号而非集团军槽号。先选定本方全部有效计划，再统一执行。
func (s *State) commandSector(side string, cmd ArmyOrder) error {
	if cmd.ArmyID < 1 || cmd.ArmyID > 3 || cmd.General != 0 || len(cmd.UnitIDs) != 0 || len(cmd.Line) != 0 {
		return errors.New("Invalid army order")
	}
	var plans []*Army
	for i := range s.Armies {
		a := &s.Armies[i]
		if a.Side == side && a.Sector == cmd.ArmyID && a.Mode != "idle" && s.ArmyBelongsTo(a, cmd.Nation) {
			plans = append(plans, a)
		}
	}
	if len(plans) == 0 {
		return errors.New("No active plan")
	}
	pause := cmd.Action == "sector-pause"
	for _, a := range plans {
		if a.Paused == pause {
			continue
		}
		a.Paused = pause
		if pause {
			s.stopArmyPaths(a, true)
			a.Targets = nil
		} else {
			// 只恢复自动部署，玩家接管的成员继续执行自己的命令。
			s.deployArmy(a)
		}
	}
	s.refreshObservation()
	return nil
}

// 以当前驻地分区，三军一次成编。队友已完成编制或任命时保留其决定。
func (s *State) organizeSectors(side string, cmd ArmyOrder) error {
	if cmd.ArmyID != 0 || cmd.General != 0 || len(cmd.UnitIDs) != 0 || len(cmd.Line) != 0 {
		return errors.New("Invalid army order")
	}
	var used [9]bool
	for i := range s.Armies {
		a := &s.Armies[i]
		if a.Side != side {
			continue
		}
		if s.ArmyBelongsTo(a, cmd.Nation) {
			return errors.New("Already organized")
		}
		used[a.ID] = true
	}
	var sectors [3][]string
	for i := range s.Units {
		u := &s.Units[i]
		if u.Side != side || u.Nation != cmd.Nation {
			continue
		}
		if u.General != 0 || s.unitArmy(u) != nil {
			return errors.New("Already organized")
		}
		sector := (u.At % s.Width) * 3 / s.Width
		if s.Theater == "east" {
			sector = (u.At / s.Width) * 3 / s.Height
		}
		sectors[sector] = append(sectors[sector], u.ID)
	}
	// 同阵营共用八个军号，优先取战区同号。全部分配成功后再一次写入。
	var formed []Army
	for i, members := range sectors {
		if len(members) == 0 {
			continue
		}
		id := i + 1
		if used[id] {
			id = 1 + slices.Index(used[1:], false)
			if id == 0 {
				return errors.New("Army limit reached")
			}
		}
		used[id] = true
		formed = append(formed, Army{ID: id, Sector: i + 1, Side: side, Members: members, Mode: "idle"})
	}
	if len(formed) == 0 {
		return errors.New("Invalid army members")
	}
	s.Armies = append(s.Armies, formed...)
	return nil
}

func (a *Army) forget(id string) {
	a.Members = slices.DeleteFunc(a.Members, func(member string) bool { return member == id })
	a.releaseManual(id)
	a.removeTarget(id)
}

func (a *Army) releaseManual(id string) {
	a.Manual = slices.DeleteFunc(a.Manual, func(member string) bool { return member == id })
	if len(a.Manual) == 0 {
		a.Manual = nil
	}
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
