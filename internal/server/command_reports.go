package server

import (
	"fmt"
	"wargame/internal/engine"
)

// 本方协作记录只随房间存在。独立于战斗事件、存档和回放的容量。
const commandReportLimit = 12

type commandReport struct {
	Minute int    `json:"minute"`
	Text   string `json:"text"`
	At     int    `json:"at"`
}

type commandView struct {
	*engine.State
	CommandReports []commandReport `json:"commandReports,omitempty"`
}

// 终局解除战场迷雾时，协作记录仍按连接所属阵营单独取出。
func (r *room) commandView(side string) commandView {
	return commandView{State: r.state.ViewFor(side), CommandReports: r.commandReports[side]}
}

// 仅在房间锁内、军令成功后调用。发令人只取已核验席位的公开名称。
func (r *room) recordCommand(p seat, req command) {
	if r.solo || req.Type != "army" {
		return
	}
	var action string
	switch req.Action {
	case "defend":
		action = "绘制防线"
	case "attack":
		action = "绘制进攻线"
	case "queue-defend":
		action = "追加防线"
	case "queue-attack":
		action = "追加进攻线"
	case "pause":
		action = "暂停计划"
	default:
		return
	}
	for _, other := range r.seats {
		if other.Side == p.Side && other.conn != nil && other.conn != p.conn {
			r.recordArmyLine(p, req, action)
			return
		}
	}
}

func (r *room) recordArmyLine(p seat, req command, action string) {
	for i := range r.state.Armies {
		a := &r.state.Armies[i]
		if a.Side != p.Side || a.ID != req.ArmyID {
			continue
		}
		// 取已生效的计划，追加取队尾，暂停取当前线。首个陆地或桥梁格用于定位。
		line := a.Front
		if req.Action == "queue-defend" || req.Action == "queue-attack" {
			line = a.Queue[len(a.Queue)-1].Line
		} else if a.Mode == "attack" {
			line = a.Offensive
		}
		for _, at := range line {
			if r.state.Cells[at].Terrain == "river" {
				continue
			}
			report := commandReport{Minute: r.state.Minute, At: at, Text: fmt.Sprintf("指挥官「%s」为第%d集团军%s。", p.Name, a.ID, action)}
			if r.commandReports == nil {
				r.commandReports = make(map[string][]commandReport, 2)
			}
			list := r.commandReports[p.Side]
			if len(list) == commandReportLimit {
				copy(list, list[1:])
				list = list[:commandReportLimit-1]
			}
			r.commandReports[p.Side] = append(list, report)
			return
		}
	}
}
