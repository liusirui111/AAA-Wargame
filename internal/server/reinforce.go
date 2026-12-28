package server

import (
	"maps"
	"slices"
)

// 不淘汰旧回执，防止延迟重发的有效命令再次扣款。
const maxReinforcementReceipts = 8192

type reinforcementReceipt struct {
	unitID  string
	amount  int
	message string
}

// 在房间锁内按席位确定阵营，处理重发、余额结算、持久化和通知。
func (r *room) reinforce(c *client, side string, req command) string {
	if req.RequestID <= 0 || req.UnitID == "" || req.Target == nil {
		return "invalid request"
	}
	amount := *req.Target
	if prior, ok := c.reinforcements[req.RequestID]; ok {
		if prior.unitID != req.UnitID || prior.amount != amount {
			return "invalid request"
		}
		if prior.message == "" {
			c.respond(req.RequestID, "")
		}
		return prior.message
	}
	if amount <= 0 {
		return "Invalid reinforcement"
	}
	if len(req.UnitID) > 48 {
		return "Not your unit"
	}
	if len(c.reinforcements) >= maxReinforcementReceipts {
		return "too many requests"
	}
	if c.reinforcements == nil {
		c.reinforcements = make(map[requestID]reinforcementReceipt)
	}
	msg := r.commitReinforcement(side, req.UnitID, amount)
	c.reinforcements[req.RequestID] = reinforcementReceipt{req.UnitID, amount, msg}
	if msg == "" {
		r.sendViews(side)
		c.respond(req.RequestID, "")
	}
	return msg
}

func (r *room) commitReinforcement(side, unitID string, amount int) string {
	// 部队、军费和战报一起写盘，失败时不向任何席位发布未保存的变更。
	next := *r.state
	next.Units = slices.Clone(next.Units)
	next.Funds = maps.Clone(next.Funds)
	next.Events = slices.Clone(next.Events)
	if err := next.Reinforce(side, unitID, amount); err != nil {
		return err.Error()
	}
	if err := r.saveState(&next); err != nil {
		logSaveError(err)
		return "storage error"
	}
	r.state = &next
	return ""
}
