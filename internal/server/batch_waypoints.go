package server

import (
	"crypto/rand"
	"encoding/binary"
	"encoding/json"

	"wargame/internal/engine"
)

type pendingWaypoints struct {
	id       uint64
	action   string
	stops    []engine.WaypointStop
	commit   func(*engine.State, string) error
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
	case "preview-waypoints", "preview-march":
		return req.Target != nil && validCommandFields(data, "type", "action", "armyId", "unitIds", "target", "requestId", "expectedRoster")
	case "commit-waypoints", "commit-march":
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
	pending := &pendingWaypoints{}
	if req.Action == "preview-march" {
		plan, err := r.state.PreviewGroupMarch(side, req.UnitIDs, *req.Target)
		if err != nil {
			return err.Error()
		}
		pending.action = "commit-march"
		pending.stops = plan.Stops()
		pending.commit = func(s *engine.State, side string) error { return s.CommitGroupMarch(side, plan) }
	} else {
		plan, err := r.state.PreviewWaypoints(side, req.UnitIDs, *req.Target)
		if err != nil {
			return err.Error()
		}
		pending.action = "commit-waypoints"
		pending.stops = plan.Stops()
		pending.commit = func(s *engine.State, side string) error { return s.CommitWaypoints(side, plan) }
	}
	var raw [8]byte
	rand.Read(raw[:])
	id := 1 + (binary.LittleEndian.Uint64(raw[:]) >> 12)
	// 引擎按编号排序，版本也按实际落点顺序保存。同目标重发即使路径相同也应重新确认。
	stops := pending.stops
	versions := make([]manualRevision, len(stops))
	for i, stop := range stops {
		versions[i] = r.rosters[side].Units[stop.UnitID]
	}
	pending.id, pending.versions = id, versions
	c.waypoints = pending
	data, _ := json.Marshal(struct {
		Type      string                `json:"type"`
		RequestID requestID             `json:"requestId"`
		PreviewID uint64                `json:"previewId"`
		Stops     []engine.WaypointStop `json:"stops"`
	}{"waypoint-preview", req.RequestID, id, stops})
	c.send(data)
	return ""
}

func (r *room) commitWaypoints(c *client, side string, req command) string {
	pending := c.waypoints
	if pending == nil || pending.id != req.PreviewID || pending.action != req.Action {
		return "Preview changed"
	}
	// 匹配的编号只消费一次；过期编号不会冲掉更新的预览。
	c.waypoints = nil
	stops := pending.stops
	for i, stop := range stops {
		if r.rosters[side].Units[stop.UnitID] != pending.versions[i] {
			return "Preview changed"
		}
	}
	if err := pending.commit(r.state, side); err != nil {
		return err.Error()
	}
	for _, stop := range stops {
		r.invalidateUnitOrder(side, stop.UnitID)
	}
	return ""
}
