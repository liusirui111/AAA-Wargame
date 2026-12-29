package server

import "encoding/json"

// 版本只随本方视图发送，不写存档。成员换军时更新原军、新军及该部队的版本。
type rosterRevisions struct {
	Armies map[int]manualRevision    `json:"armies"`
	Units  map[string]manualRevision `json:"units"`
	owners map[string]int
}

func (r *room) rosterView(side string) *rosterRevisions {
	if r.rosters == nil {
		r.rosters = make(map[string]*rosterRevisions, 2)
	}
	previous := r.rosters[side]
	current := &rosterRevisions{Armies: map[int]manualRevision{}, Units: map[string]manualRevision{}, owners: map[string]int{}}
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
	case "assign":
		fields = append(fields, "unitIds")
	case "disband":
	default:
		return false
	}
	return validCommandFields(data, fields...)
}

// 房间锁内整批核对后再交给引擎。解散只核对军的成员版本，编入另按所选部队逐一核对。
func (r *room) checkRoster(side string, req command) string {
	var want struct {
		Army  manualRevision
		Units []manualRevision
	}
	fields := []string{"army"}
	if req.Action == "assign" {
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
	if current == nil || current.Armies[req.ArmyID] != want.Army {
		return "Plan changed"
	}
	for i, id := range req.UnitIDs {
		if current.Units[id] != want.Units[i] {
			return "Plan changed"
		}
	}
	return ""
}
