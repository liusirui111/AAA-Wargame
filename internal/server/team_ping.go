package server

import (
	"encoding/json"
	"time"
)

// 调用方持有房间锁并已核对当前连接及终局。只传递格号，不查询敌情，也不生成战局快照。
func (r *room) teamPing(index int, at *int, now time.Time) string {
	if at == nil || *at < 0 || *at >= len(r.state.Cells) {
		return "invalid request"
	}
	sender := &r.seats[index]
	var team []*client
	for _, p := range r.seats {
		if p.Side == sender.Side && p.conn != nil {
			team = append(team, p.conn)
		}
	}
	if r.solo || len(team) < 2 {
		return "teammate required"
	}
	if now.Sub(sender.lastPing) < 3*time.Second {
		return "too many requests"
	}
	sender.lastPing = now
	data, _ := json.Marshal(struct {
		Type string `json:"type"`
		At   int    `json:"at"`
	}{"ping", *at})
	for _, c := range team {
		c.send(data)
	}
	return ""
}
