package server

import "encoding/json"

// 与取消动作共用房间锁。瞄准方式、目标与截止分钟标识当时的校射，部队版本防止同格同分钟换令。
func (r *room) checkCancelBarrage(side string, req command) string {
	var want struct {
		AutoAim      *bool          `json:"autoAim"`
		Aim          *int           `json:"aim"`
		Until        int            `json:"until"`
		UnitRevision manualRevision `json:"unitRevision"`
	}
	if req.Type != "tactic" || req.Action != "cancel-barrage" || req.Target == nil || *req.Target != -1 ||
		!validCommandFields(req.ExpectedBarrage, "autoAim", "aim", "until", "unitRevision") ||
		json.Unmarshal(req.ExpectedBarrage, &want) != nil || want.AutoAim == nil || want.Aim == nil ||
		*want.Aim < 0 || *want.Aim >= len(r.state.Cells) || want.Until <= 0 || want.UnitRevision == 0 {
		return "invalid request"
	}
	for i := range r.state.Units {
		u := &r.state.Units[i]
		if u.Side != side || u.ID != req.UnitID {
			continue
		}
		current := r.rosters[side]
		if current == nil || current.Units[u.ID] != want.UnitRevision || u.Stance != "barrage" ||
			u.AutoAim != *want.AutoAim || u.Aim != *want.Aim || u.Until != want.Until || u.Until <= r.state.Minute {
			return "Barrage changed"
		}
		return ""
	}
	return "Not your unit"
}
