package server

import (
	"crypto/rand"
	"encoding/binary"
	"encoding/json"

	"wargame/internal/engine"
)

type pendingWaypoints struct {
	id   uint64
	plan *engine.WaypointPreview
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
		return req.Target != nil && validCommandFields(data, "type", "action", "armyId", "unitIds", "target", "requestId")
	case "commit-waypoints":
		return req.PreviewID > 0 && req.PreviewID <= 1<<53-1 && validCommandFields(data, "type", "action", "armyId", "previewId", "requestId")
	}
	return false
}

// 只在当前连接持有一份预览。随机编号限制在浏览器可精确表示的正整数范围内。
func (r *room) previewWaypoints(c *client, side string, req command) string {
	c.waypoints = nil
	plan, err := r.state.PreviewWaypoints(side, req.UnitIDs, *req.Target)
	if err != nil {
		return err.Error()
	}
	var raw [8]byte
	rand.Read(raw[:])
	id := 1 + (binary.LittleEndian.Uint64(raw[:]) >> 12)
	c.waypoints = &pendingWaypoints{id: id, plan: plan}
	data, _ := json.Marshal(struct {
		Type      string                `json:"type"`
		RequestID requestID             `json:"requestId"`
		PreviewID uint64                `json:"previewId"`
		Stops     []engine.WaypointStop `json:"stops"`
	}{"waypoint-preview", req.RequestID, id, plan.Stops()})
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
	if err := r.state.CommitWaypoints(side, pending.plan); err != nil {
		return err.Error()
	}
	for _, stop := range pending.plan.Stops() {
		r.invalidateUnitOrder(side, stop.UnitID)
	}
	return ""
}
