package server

import (
	"slices"
	"strings"
)

// 表决绑定席位和当前连接。空阵营表示对局结束，两方都要清票。
func (r *room) clearVotes(side string) {
	for i := range r.seats {
		if side == "" || r.seats[i].Side == side {
			r.seats[i].voted = false
		}
	}
}

// 房间锁覆盖计票、保存和发布。所有保留席位均有一票，掉线不减少所需票数。
func (r *room) surrender(i int, req command) string {
	if req.RequestID <= 0 || req.Action != "vote" && req.Action != "withdraw" {
		return "invalid request"
	}
	if r.state.VictoryTarget <= 0 {
		return "surrender unavailable"
	}
	p := &r.seats[i]
	if req.Action == "withdraw" {
		if !p.voted {
			return "not voted"
		}
		p.voted = false
	} else {
		if p.voted {
			return "already voted"
		}
		opponent, unanimous := r.solo, true
		for j, other := range r.seats {
			if other.Side != p.Side {
				opponent = true
			} else if j != i && !other.voted {
				unanimous = false
			}
		}
		if !opponent {
			return "opponent required"
		}
		if unanimous {
			if msg := r.commitSurrender(p.Side); msg != "" {
				return msg
			}
		} else {
			p.voted = true
		}
	}
	if r.state.Winner != "" {
		r.broadcast()
	} else {
		r.sendViews(p.Side)
	}
	p.conn.respond(req.RequestID, "")
	return ""
}

func (r *room) commitSurrender(side string) string {
	// 投降会追加战报、清除集火并重建终局全图情报。写盘前隔离这些可变数据，
	// 失败时保留原有战场、迷雾、时钟和其他人的票，最后一票仍可重试。
	next := *r.state
	next.Events = slices.Clone(next.Events)
	next.Armies = slices.Clone(next.Armies)
	next.Intel = nil
	if err := next.Surrender(side); err != nil {
		return strings.ToLower(err.Error())
	}
	if err := r.saveState(&next); err != nil {
		logSaveError(err)
		return "storage error"
	}
	r.state = &next
	r.speed = 0
	r.clearVotes("")
	return ""
}
