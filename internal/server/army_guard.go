package server

import (
	"encoding/json"
	"regexp"
	"slices"

	"wargame/internal/engine"
)

// 64 个最长编号可同时出现在成员和手操两表中，另有当前、后续三段及本次新线。
const armyCommandLimit = 10 << 10

func (req command) armyFields(data []byte) bool {
	switch req.Action {
	case "clear":
		return req.Type == "army" && validCommandFields(data, "type", "action", "armyId", "expectedArmy", "requestId")
	case "attack", "defend", "queue-attack", "queue-defend":
		return req.Type == "army" && validCommandFields(data, "type", "action", "armyId", "line", "expectedArmy", "requestId")
	}
	return false
}

// 只有携带整军快照的四类画线报文可以超过普通命令上限。
// 清除计划也需要完整快照，沿用画线报文的长度上限。
func largeArmyCommand(data []byte) bool {
	var req command
	// 长编号的六十余支部队连同逐个版本也可能超过普通报文上限。
	if json.Unmarshal(data, &req) != nil {
		return false
	}
	// 最长编号的整军炮兵名单加开关可能超过四千字节，只放行带名单的炮击开关。
	if req.ExpectedGuns != nil {
		return req.gunFields(data)
	}
	if req.ExpectedArmy != nil {
		return req.armyFields(data)
	}
	switch req.Action {
	case "assign", "form", "defend", "attack", "preview-waypoints", "preview-march":
		return req.ExpectedRoster != nil && req.rosterFields(data)
	}
	return false
}

var snapshotUnitID = regexp.MustCompile("^[A-Za-z0-9_-]{1,48}$")

func snapshotSet(ids []string, members map[string]bool) (map[string]bool, bool) {
	if ids == nil || len(ids) > 64 {
		return nil, false
	}
	set := make(map[string]bool, len(ids))
	for _, id := range ids {
		if !snapshotUnitID.MatchString(id) || set[id] || members != nil && !members[id] {
			return nil, false
		}
		set[id] = true
	}
	return set, true
}

func sameSnapshotSet(ids []string, set map[string]bool) bool {
	if len(ids) != len(set) {
		return false
	}
	for _, id := range ids {
		if !set[id] {
			return false
		}
	}
	return true
}

// 只比较军令会覆盖的内容，正常行军、进度和目标变化不构成冲突。房间锁覆盖检查及执行。
func (r *room) checkExpectedArmy(side string, req command) string {
	var want struct {
		ManualRevision  manualRevision
		Mode            string
		Line            []*int
		Queue           []json.RawMessage
		Members, Manual []string
		Paused          *bool
		FireAt          *int
		FocusRevision   manualRevision
	}
	raw := req.ExpectedArmy
	fields := []string{"mode", "line", "queue", "members", "manual", "paused", "manualRevision"}
	if req.Action == "clear" {
		fields = append(fields, "fireAt", "focusRevision")
	}
	if req.ArmyID < 1 || req.ArmyID > 8 || !validCommandFields(raw, fields...) ||
		json.Unmarshal(raw, &want) != nil || want.Line == nil || len(want.Line) > 96 || want.Queue == nil || len(want.Queue) > 3 || want.Paused == nil || len(want.Members) == 0 {
		return "Invalid army order"
	}
	// 手操名单不变时，队友也可能刚刚改令或追加续站。清除计划必须核对版本。
	if req.Action == "clear" && (want.ManualRevision == 0 || want.FireAt == nil || *want.FireAt < -1 || *want.FireAt >= len(r.state.Cells)) {
		return "Invalid army order"
	}
	switch want.Mode {
	case "idle":
		if len(want.Line) != 0 || len(want.Queue) != 0 || len(want.Manual) != 0 || *want.Paused {
			return "Invalid army order"
		}
	case "attack", "defend":
		if len(want.Line) == 0 {
			return "Invalid army order"
		}
	default:
		return "Invalid army order"
	}
	members, ok := snapshotSet(want.Members, nil)
	if !ok {
		return "Invalid army order"
	}
	manual, ok := snapshotSet(want.Manual, members)
	if !ok {
		return "Invalid army order"
	}
	line, ok := armyLine(want.Line)
	if !ok {
		return "Invalid army order"
	}
	cells := len(r.state.Cells)
	seen := make(map[int]bool, len(line))
	for _, at := range line {
		if at < 0 || at >= cells || seen[at] {
			return "Invalid army order"
		}
		seen[at] = true
	}
	queue := make([]engine.ArmyStage, len(want.Queue))
	for i, part := range want.Queue {
		queue[i], _, ok = readPlanStage(part, cells, false)
		if !ok {
			return "Invalid army order"
		}
	}
	for i := range r.state.Armies {
		a := &r.state.Armies[i]
		if a.Side != side || a.ID != req.ArmyID {
			continue
		}
		if req.Action == "clear" {
			fireAt := -1
			if a.FireAt != nil {
				fireAt = *a.FireAt
			}
			// 集火切回原格也会换号，旧端未携带版本时仍按格号核对。
			if want.FocusRevision != 0 && want.FocusRevision != r.focusStamps[side][a.ID].revision {
				return "Plan changed"
			}
			if *want.FireAt != fireAt {
				return "Plan changed"
			}
		}
		actual := a.Front
		if a.Mode == "attack" {
			actual = a.Offensive
		}
		// 追加只在队尾新增阶段，不接管队友的手操路线。重画会替换原计划，必须核对手操名单。
		appending := req.Action == "queue-attack" || req.Action == "queue-defend"
		if !appending && want.ManualRevision != 0 && want.ManualRevision != r.manualRevisions[side][a.ID] {
			return "Plan changed"
		}
		if a.Mode == want.Mode && a.Paused == *want.Paused && slices.Equal(line, actual) &&
			slices.EqualFunc(a.Queue, queue, samePlanStage) && sameSnapshotSet(a.Members, members) && (appending || sameSnapshotSet(a.Manual, manual)) {
			return ""
		}
		break
	}
	return "Plan changed"
}
