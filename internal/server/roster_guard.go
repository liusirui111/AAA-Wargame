package server

import "encoding/json"

// 版本只随本方视图发送，不写存档。成员换军时更新原军、新军及该部队的版本。
type rosterRevisions struct {
	ArmyIdentities map[int]manualRevision    `json:"armyIdentities"`
	Armies         map[int]manualRevision    `json:"armies"`
	Units          map[string]manualRevision `json:"units"`
	owners         map[string]int
}

func (r *room) rosterView(side string) *rosterRevisions {
	if r.rosters == nil {
		r.rosters = make(map[string]*rosterRevisions, 2)
	}
	previous := r.rosters[side]
	current := &rosterRevisions{
		ArmyIdentities: map[int]manualRevision{},
		Armies:         map[int]manualRevision{},
		Units:          map[string]manualRevision{},
		owners:         map[string]int{},
	}
	for i := range r.state.Units {
		u := &r.state.Units[i]
		if u.Side == side {
			current.owners[u.ID] = 0
		}
	}
	for i := range r.state.Armies {
		a := &r.state.Armies[i]
		if a.Side != side {
			continue
		}
		current.Armies[a.ID] = 0
		for _, id := range a.Members {
			current.owners[id] = a.ID
		}
	}
	var changed [9]bool
	if previous != nil {
		for id, old := range previous.owners {
			if next, ok := current.owners[id]; !ok || next != old {
				changed[old] = true
			}
		}
	}
	for id, owner := range current.owners {
		if previous != nil {
			if old, ok := previous.owners[id]; ok && owner == old {
				current.Units[id] = previous.Units[id]
			} else {
				changed[owner] = true
			}
		}
		if current.Units[id] == 0 {
			current.Units[id] = newRosterRevision()
		}
	}
	for id := range current.Armies {
		// 军号连续存在时沿用身份号。解散或撤空后从本方视图移除，同号重建重新发号。
		if previous != nil {
			current.ArmyIdentities[id] = previous.ArmyIdentities[id]
		}
		if current.ArmyIdentities[id] == 0 {
			current.ArmyIdentities[id] = newRosterRevision()
		}
		if previous != nil && !changed[id] {
			current.Armies[id] = previous.Armies[id]
		}
		if current.Armies[id] == 0 {
			current.Armies[id] = newRosterRevision()
		}
	}
	r.rosters[side] = current
	return current
}

// 未编组部队也可以收到手令。只撤回这支部队的旧版本，不让无关部队的操作打断编入。
func (r *room) invalidateUnitOrder(side, id string) {
	if current := r.rosters[side]; current != nil {
		delete(current.Units, id)
	}
}

func (req command) rosterFields(data []byte) bool {
	if req.Type != "army" {
		return false
	}
	fields := []string{"type", "action", "armyId", "requestId", "expectedRoster"}
	switch req.Action {
	case "defend", "attack":
		fields = append(fields, "unitIds", "line")
	case "preview-waypoints", "preview-march":
		return req.validWaypointFields(data)
	case "assign", "join-free", "form":
		fields = append(fields, "unitIds")
	case "disband":
	default:
		return false
	}
	return validCommandFields(data, fields...)
}

// 房间锁内整批核对后再交给引擎。解散只核对军的成员版本，编入另按所选部队逐一核对。
func (r *room) checkRoster(side string, req command) string {
	if req.Action == "defend" || req.Action == "attack" || req.Action == "form" {
		return r.checkSelection(side, req)
	}
	var want struct {
		Army  manualRevision
		Units []manualRevision
	}
	fields := []string{"army"}
	if req.Action == "join-free" && len(req.UnitIDs) != 1 {
		return "Invalid army members"
	}
	if req.Action == "assign" || req.Action == "join-free" {
		if len(req.UnitIDs) == 0 || len(req.UnitIDs) > 64 {
			return "Invalid army order"
		}
		fields = append(fields, "units")
	}
	if req.ArmyID < 1 || req.ArmyID > 8 || !validCommandFields(req.ExpectedRoster, fields...) ||
		json.Unmarshal(req.ExpectedRoster, &want) != nil || want.Army == 0 || len(want.Units) != len(req.UnitIDs) {
		return "Invalid army order"
	}
	if req.Action == "assign" {
		if _, ok := snapshotSet(req.UnitIDs, nil); !ok {
			return "Invalid army order"
		}
	}
	current := r.rosters[side]
	if current == nil {
		return "Plan changed"
	}
	// 接收增援只认同一支军，允许队友同时接收别的增援。编入、解散仍核对完整成员版本。
	versions := current.Armies
	if req.Action == "join-free" {
		versions = current.ArmyIdentities
	}
	if versions[req.ArmyID] != want.Army {
		return "Plan changed"
	}
	for i, id := range req.UnitIDs {
		if current.Units[id] == want.Units[i] {
			continue
		}
		if req.Action != "join-free" || current.owners[id] == 0 && r.joinWouldDeploy(side, req.ArmyID, id) {
			return "Plan changed"
		}
	}
	return ""
}

// 接收时只保护会被自动部署覆盖的新令。改道和续站按引擎原规则保留手操，已编组仍交给引擎拒绝。
func (r *room) joinWouldDeploy(side string, armyID int, id string) bool {
	for i := range r.state.Armies {
		a := &r.state.Armies[i]
		if a.Side != side || a.ID != armyID {
			continue
		}
		if a.Mode == "idle" || a.Paused {
			return false
		}
		for j := range r.state.Units {
			u := &r.state.Units[j]
			if u.Side == side && u.ID == id {
				return len(u.Path) == 0 && len(u.Waypoints) == 0 && u.Stance == ""
			}
		}
		break
	}
	return false
}

// 临时选区没有既有军号。先按报文原序检查所有部队的版本，再交给引擎排站或部署。
func (r *room) checkSelection(side string, req command) string {
	invalid, changed := "Invalid army order", "Plan changed"
	if req.Action == "preview-waypoints" || req.Action == "preview-march" {
		invalid, changed = "Invalid batch", "Preview changed"
	} else if req.ArmyID < 1 || req.ArmyID > 8 {
		return invalid
	}
	var want struct{ Units []manualRevision }
	if len(req.UnitIDs) == 0 || !validCommandFields(req.ExpectedRoster, "units") ||
		json.Unmarshal(req.ExpectedRoster, &want) != nil || len(want.Units) != len(req.UnitIDs) {
		return invalid
	}
	if _, ok := snapshotSet(req.UnitIDs, nil); !ok {
		return invalid
	}
	current := r.rosters[side]
	for i, id := range req.UnitIDs {
		if current == nil || current.Units[id] != want.Units[i] {
			return changed
		}
	}
	return ""
}
