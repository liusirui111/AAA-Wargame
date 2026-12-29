package server

import (
	"encoding/json"
	"slices"
)

func (req command) gunOrder() bool {
	return req.Type == "army" && req.ArmyID >= 1 && req.ArmyID <= 8 && (req.Action == "fire-on" || req.Action == "fire-off")
}

// 在房间锁内逐支校对确认时的本军炮兵，不按总数判断，也不让刚进城的溃兵被旧命令接管。
func (r *room) checkGuns(side string, req command) string {
	var rows []json.RawMessage
	if !req.gunOrder() || json.Unmarshal(req.ExpectedGuns, &rows) != nil || len(rows) == 0 || len(rows) > 64 {
		return "Invalid army order"
	}
	want := make(map[string]bool, len(rows))
	for _, raw := range rows {
		var gun struct {
			ID          string `json:"id"`
			AutoBarrage *bool  `json:"autoBarrage"`
		}
		if !validCommandFields(raw, "id", "autoBarrage") || json.Unmarshal(raw, &gun) != nil || !snapshotUnitID.MatchString(gun.ID) || gun.AutoBarrage == nil {
			return "Invalid army order"
		}
		if _, duplicate := want[gun.ID]; duplicate {
			return "Invalid army order"
		}
		want[gun.ID] = *gun.AutoBarrage
	}
	for _, army := range r.state.Armies {
		if army.Side != side || army.ID != req.ArmyID {
			continue
		}
		// 与集团军开关范围一致。重整中可以预设开关，仍在溃退的炮兵不可操作。
		for i := range r.state.Units {
			u := &r.state.Units[i]
			if u.Side != side || u.Kind != "artillery" || u.Routed || !slices.Contains(army.Members, u.ID) {
				continue
			}
			if enabled, ok := want[u.ID]; !ok || enabled != u.AutoBarrage {
				return "Guns changed"
			}
			delete(want, u.ID)
		}
		break
	}
	if len(want) != 0 {
		return "Guns changed"
	}
	return ""
}

func (req command) gunFields(data []byte) bool {
	return req.gunOrder() && validCommandFields(data, "type", "action", "armyId", "expectedGuns", "requestId")
}
