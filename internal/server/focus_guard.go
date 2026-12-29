package server

import "encoding/json"

type focusStamp struct {
	at       int
	revision manualRevision
}

func focusCell(at *int) int {
	if at == nil {
		return -1
	}
	return *at
}

// 集火版本独立于手操和编制。失去视野、射程或可用成员时，引擎清空目标，本方下一份视图随之换号。
// 只保留现存军号，解散后同号重建或重启读档均会重新发号。
func (r *room) focusRevisionView(side string) map[int]manualRevision {
	if r.focusStamps == nil {
		r.focusStamps = make(map[string]map[int]focusStamp, 2)
	}
	previous := r.focusStamps[side]
	current := make(map[int]focusStamp)
	view := make(map[int]manualRevision)
	for i := range r.state.Armies {
		a := &r.state.Armies[i]
		if a.Side != side {
			continue
		}
		at := focusCell(a.FireAt)
		stamp := previous[a.ID]
		if stamp.revision == 0 || stamp.at != at {
			stamp = focusStamp{at: at, revision: newRosterRevision()}
		}
		view[a.ID] = stamp.revision
		current[a.ID] = stamp
	}
	r.focusStamps[side] = current
	return view
}

func (req command) focusFields(data []byte) bool {
	if req.Type != "army" {
		return false
	}
	fields := []string{"type", "action", "armyId", "requestId", "expectedFocusRevision"}
	switch req.Action {
	case "focus-fire":
		if len(req.Line) != 1 || req.Line[0] == nil {
			return false
		}
		fields = append(fields, "line")
	case "clear-focus":
	default:
		return false
	}
	return validCommandFields(data, fields...)
}

// 与执行军令共用房间锁。只读检查原版本，拒绝时不触发换号，也不查询其他阵营的目标。
func (r *room) checkFocus(side string, req command) string {
	var expected manualRevision
	if req.Action != "focus-fire" && req.Action != "clear-focus" || json.Unmarshal(req.ExpectedFocusRevision, &expected) != nil {
		return "invalid request"
	}
	for i := range r.state.Armies {
		a := &r.state.Armies[i]
		if a.Side != side || a.ID != req.ArmyID {
			continue
		}
		stamp := r.focusStamps[side][a.ID]
		if stamp.revision != expected || stamp.at != focusCell(a.FireAt) {
			return "Focus changed"
		}
		return ""
	}
	return "Invalid army order"
}
