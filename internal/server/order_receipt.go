package server

import "encoding/json"

type appliedUnit struct {
	Before manualRevision `json:"before"`
	After  manualRevision `json:"after"`
}

// 在房间锁内以本次发给同方的状态为准。只向发令连接证明原有部队的版本变化。
func (c *client) acknowledgeOrder(id requestID, before, after map[string]manualRevision) {
	var applied map[string]appliedUnit
	for unit, old := range before {
		if next := after[unit]; next != 0 && next != old {
			if applied == nil {
				applied = make(map[string]appliedUnit)
			}
			applied[unit] = appliedUnit{Before: old, After: next}
		}
	}
	if len(applied) == 0 {
		c.respond(id, "")
		return
	}
	data, _ := json.Marshal(struct {
		Type         string                 `json:"type"`
		RequestID    requestID              `json:"requestId"`
		AppliedUnits map[string]appliedUnit `json:"appliedUnits"`
	}{"ack", id, applied})
	c.send(data)
}
