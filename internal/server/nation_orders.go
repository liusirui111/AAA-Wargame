package server

// 在同一把房间锁内，从席位读取指挥权。盟国共享视野和道路，不共享军令。
func (r *room) nationAllows(p seat, req command) bool {
	if !r.state.NationsEnabled() {
		return true
	}
	if p.Nation == "" {
		return false
	}
	own := make(map[string]bool)
	general := 0
	if req.Action == "appoint" {
		if req.Type == "army" && req.General != nil {
			general = *req.General
		}
		if req.Type == "tactic" && req.Target != nil {
			general = *req.Target
		}
	}
	for _, u := range r.state.Units {
		if u.Side != p.Side {
			continue
		}
		own[u.ID] = u.Nation == p.Nation
		if general > 0 && general == u.General && !own[u.ID] {
			return false
		}
	}
	for _, id := range req.UnitIDs {
		if !own[id] {
			return false
		}
	}
	for _, a := range r.state.Armies {
		if a.Side != p.Side {
			continue
		}
		target := req.Type == "army" && req.Action != "sector-pause" && req.Action != "sector-resume" && a.ID == req.ArmyID
		if target || (general > 0 && general == a.General) {
			for _, id := range a.Members {
				if !own[id] {
					return false
				}
			}
		}
	}
	if req.Type == "army" {
		return true
	}
	switch req.Action {
	case "preview-march", "preview-waypoints", "commit-march", "commit-waypoints":
		// 预览在当前连接上创建，确认只能消费该连接保存的预览。
		return true
	}
	if req.Type == "tactic" && req.UnitID == "town" {
		return req.Target != nil && *req.Target >= 0 && *req.Target < len(r.state.Cells) && r.state.Cells[*req.Target].Nation == p.Nation
	}
	return own[req.UnitID]
}
