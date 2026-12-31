package server

import "encoding/json"

type marchPreviewRequest struct {
	Type   string `json:"type"`
	Seq    int64  `json:"seq"`
	UnitID string `json:"unitId"`
	Target *int   `json:"target"`
}

type marchPreviewReply struct {
	marchPreviewRequest
	From    *int   `json:"from,omitempty"`
	Path    *[]int `json:"path,omitempty"`
	Minutes *int   `json:"minutes,omitempty"`
	Error   string `json:"error,omitempty"`
}

// 只让当前连接查询本席阵营。路线由引擎独立构造，不保存预览，也不改变当前军令。
func (r *room) sendMarchPreview(c *client, data []byte) bool {
	var reply marchPreviewReply
	req := &reply.marchPreviewRequest
	err := json.Unmarshal(data, req)
	if req.Seq < 1 || req.Seq > 1<<53-1 {
		req.Seq = 0
	}
	if err != nil || req.Seq == 0 || req.Target == nil || req.UnitID == "" || !validCommandFields(data, "type", "seq", "unitId", "target") {
		reply.Error = "invalid request"
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	for i := range r.seats {
		seat := &r.seats[i]
		if seat.conn != c {
			continue
		}
		if reply.Error == "" && !r.nationAllows(*seat, command{Type: "order", UnitID: req.UnitID}) {
			reply.Error = "Not your nation"
		}
		if reply.Error == "" {
			from, path, minutes, err := r.state.PreviewMarch(seat.Side, req.UnitID, *req.Target)
			if err != nil {
				reply.Error = err.Error()
			} else {
				reply.From, reply.Path, reply.Minutes = &from, &path, &minutes
			}
		}
		payload, _ := json.Marshal(reply)
		c.send(payload)
		return true
	}
	return false
}
