package server

func validSeatNation(enabled bool, side, nation string) bool {
	if !enabled {
		return nation == ""
	}
	return side == "blue" && nation == "russia" ||
		side == "red" && (nation == "germany" || nation == "austria")
}

// 在房间锁内按固定顺序调度。断线保留席位，任一同国玩家在线就停止电脑接管。
func (r *room) planUnattended(plan func(string)) {
	for _, nation := range [...]string{"germany", "austria", "russia"} {
		online := false
		for _, p := range r.seats {
			if p.conn != nil && p.Nation == nation {
				online = true
				break
			}
		}
		if !online {
			plan(nation)
		}
	}
}
