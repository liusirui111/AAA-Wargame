package server

import "encoding/json"

// 只在房间锁内检查确认时会实际切换状态的本方军号，顺序无关。
func (r *room) checkSectorSelection(side string, req command) string {
	var ids []int
	if req.ArmyID < 1 || req.ArmyID > 3 || json.Unmarshal(req.ExpectedArmyIDs, &ids) != nil || len(ids) == 0 || len(ids) > 8 {
		return "Invalid army order"
	}
	var want, got uint16
	for _, id := range ids {
		if id < 1 || id > 8 || want&(1<<id) != 0 {
			return "Invalid army order"
		}
		want |= 1 << id
	}
	pause := req.Action == "sector-pause"
	for i := range r.state.Armies {
		a := &r.state.Armies[i]
		if a.Side == side && a.Sector == req.ArmyID && a.Mode != "idle" && a.Paused != pause && r.state.ArmyBelongsTo(a, req.actorNation) {
			got |= 1 << a.ID
		}
	}
	if got != want {
		return "Sector changed"
	}
	return ""
}

func (req command) sectorFields(data []byte) bool {
	return req.Type == "army" && (req.Action == "sector-pause" || req.Action == "sector-resume") &&
		validCommandFields(data, "type", "action", "armyId", "expectedArmyIds", "requestId")
}
