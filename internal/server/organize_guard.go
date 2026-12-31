package server

import "encoding/json"

// 只有携带战区名单的新请求才走严格字段检查。零号代表全军，不能把空值当作零号。
func (req command) organizeFields(data []byte) bool {
	var fields struct{ ArmyID *int }
	return req.Type == "army" && req.Action == "organize" &&
		validCommandFields(data, "type", "action", "armyId", "expectedSectors", "requestId") &&
		json.Unmarshal(data, &fields) == nil && fields.ArmyID != nil && *fields.ArmyID == 0
}

// 在发令的房间锁内核对三组成员。只读取己方当前驻地，不因区内移动或改令阻拦待命编组。
func (r *room) checkOrganizeSectors(side string, req command) string {
	var groups [][]string
	if req.Action != "organize" || req.ArmyID != 0 || json.Unmarshal(req.ExpectedSectors, &groups) != nil || len(groups) != 3 {
		return "Invalid army order"
	}
	want := make(map[string]int)
	for sector, ids := range groups {
		if ids == nil || len(want)+len(ids) > 64 {
			return "Invalid army order"
		}
		for _, id := range ids {
			if _, exists := want[id]; exists || !snapshotUnitID.MatchString(id) {
				return "Invalid army order"
			}
			want[id] = sector
		}
	}
	if len(want) == 0 {
		return "Invalid army order"
	}
	s := r.state
	for i := range s.Units {
		u := &s.Units[i]
		if u.Side != side || u.Nation != req.actorNation {
			continue
		}
		// 与引擎编组一致，东线按行，其余按列。只核对归区，不固定具体格号。
		sector := (u.At % s.Width) * 3 / s.Width
		if s.Theater == "east" {
			sector = (u.At / s.Width) * 3 / s.Height
		}
		if expected, ok := want[u.ID]; !ok || expected != sector {
			return "Sector changed"
		}
		delete(want, u.ID)
	}
	if len(want) != 0 {
		return "Sector changed"
	}
	return ""
}
