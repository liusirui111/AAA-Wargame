package server

import (
	"crypto/rand"
	"encoding/binary"
	"encoding/json"

	"wargame/internal/engine"
)

type pendingWaypoints struct {
	id       uint64
	plan     *engine.WaypointPreview
	versions []manualRevision
}

func (req command) validWaypointFields(data []byte) bool {
	if req.Type != "army" || req.RequestID <= 0 {
		return false
	}
	// 通用军令允许省略军号，本协议必须显式指定临时选区零号。
	var fields struct {
		ArmyID *int `json:"armyId"`
	}
	if json.Unmarshal(data, &fields) != nil || fields.ArmyID == nil || *fields.ArmyID != 0 {
		return false
	}
	switch req.Action {
	case "preview-waypoints":
		return req.Target != nil && validCommandFields(data, "type", "action", "armyId", "unitIds", "target", "requestId", "expectedRoster")
	case "commit-waypoints":
		return req.PreviewID > 0 && req.PreviewID <= 1<<53-1 && validCommandFields(data, "type", "action", "armyId", "previewId", "requestId")
	}
	return false
}

// 只在当前连接持有一份预览。随机编号限制在浏览器可精确表示的正整数范围内。
func (r *room) previewWaypoints(c *client, side string, req command) string {
	c.waypoints = nil
	if req.ExpectedRoster != nil {
		if msg := r.checkSelection(side, req); msg != "" {
			return msg
		}
	}
	plan, err := r.state.PreviewWaypoints(side, req.UnitIDs, *req.Target)
	if err != nil {
		return err.Error()
	}
	var raw [8]byte
	rand.Read(raw[:])
	id := 1 + (binary.LittleEndian.Uint64(raw[:]) >> 12)
	// 引擎按编号排序，版本也按实际落点顺序保存。同目标重发即使路径相同也应重新确认。
	stops := plan.Stops()
	versions := make([]manualRevision, len(stops))
	for i, stop := range stops {
		versions[i] = r.rosters[side].Units[stop.UnitID]
	}
	c.waypoints = &pendingWaypoints{id: id, plan: plan, versions: versions}
	data, _ := json.Marshal(struct {
		Type      string                `json:"type"`
		RequestID requestID             `json:"requestId"`
		PreviewID uint64                `json:"previewId"`
		Stops     []engine.WaypointStop `json:"stops"`
	}{"waypoint-preview", req.RequestID, id, stops})
	c.send(data)
	return ""
}

func (r *room) commitWaypoints(c *client, side string, id uint64) string {
	pending := c.waypoints
	if pending == nil || pending.id != id {
		return "Preview changed"
	}
	// 匹配的编号只消费一次；过期编号不会冲掉更新的预览。
	c.waypoints = nil
	stops := pending.plan.Stops()
	for i, stop := range stops {
		if r.rosters[side].Units[stop.UnitID] != pending.versions[i] {
			return "Preview changed"
		}
	}
	if err := r.state.CommitWaypoints(side, pending.plan); err != nil {
		return err.Error()
	}
	for _, stop := range stops {
		r.invalidateUnitOrder(side, stop.UnitID)
	}
	return ""
}
