package server

import "encoding/json"

// 在房间锁内按己方单位及原校射截止分钟核对。跨分钟仍可改瞄，不能改成新炮击或接管下一轮。
func (r *room) checkRetargetBarrage(side string, req command) string {
	var until int
	if req.Type != "tactic" || req.Action != "retarget-barrage" ||
		json.Unmarshal(req.ExpectedAutoUntil, &until) != nil || until <= 0 {
		return "invalid request"
	}
	for i := range r.state.Units {
		u := &r.state.Units[i]
		if u.Side != side || u.ID != req.UnitID {
			continue
		}
		if !u.AutoAim || u.Stance != "barrage" || u.Until != until || until <= r.state.Minute {
			return "Barrage changed"
		}
		return ""
	}
	return "Not your unit"
}
