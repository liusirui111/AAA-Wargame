package server

import (
	"crypto/rand"
	"encoding/binary"
	"encoding/json"
	"errors"
	"slices"
)

const maxManualRevision = 1<<53 - 1

// 省略表示旧协议。显式给出的值必须是浏览器能精确表示的正整数。
type manualRevision uint64

func (v *manualRevision) UnmarshalJSON(data []byte) error {
	var n uint64
	if json.Unmarshal(data, &n) != nil || n == 0 || n > maxManualRevision {
		return errors.New("Invalid manual revision")
	}
	*v = manualRevision(n)
	return nil
}

func newRosterRevision() manualRevision {
	var seed [8]byte
	rand.Read(seed[:])
	return 1 + manualRevision(binary.LittleEndian.Uint64(seed[:])>>12)
}

// 房间锁内按本方当前军号生成视图。旧档加载或军号复用时重新起号，不保存已撤编军队的版本。
func (r *room) manualRevisionView(side string) map[int]manualRevision {
	if r.manualRevisions == nil {
		r.manualRevisions = make(map[string]map[int]manualRevision, 2)
	}
	current := make(map[int]manualRevision)
	for _, a := range r.state.Armies {
		if a.Side != side {
			continue
		}
		v := r.manualRevisions[side][a.ID]
		if v == 0 {
			v = newRosterRevision()
		}
		current[a.ID] = v
	}
	r.manualRevisions[side] = current
	return current
}

// 按命令意图识别，不能通过比较路径识别同目标重发。取消自动瞄准只关闭开关。
func (r *room) manualArmy(side string, req command) (int, bool) {
	if req.Type != "order" {
		if req.Type != "tactic" {
			return 0, false
		}
		switch req.Action {
		case "dig", "scout", "withdraw", "barrage", "pass-through", "waypoint", "undo-waypoint":
		case "cancel":
			for i := range r.state.Units {
				u := &r.state.Units[i]
				if u.Side == side && u.ID == req.UnitID && u.AutoAim {
					return 0, false
				}
			}
		default:
			return 0, false
		}
	}
	for _, a := range r.state.Armies {
		if a.Side == side && slices.Contains(a.Members, req.UnitID) {
			return a.ID, true
		}
	}
	return 0, true
}

// 仅更新已经发放的修订号；达到安全上界时下次视图重新起号。
func (r *room) bumpManualRevision(side string, id int) {
	versions := r.manualRevisions[side]
	if v := versions[id]; v == maxManualRevision {
		delete(versions, id)
	} else if v != 0 {
		versions[id] = v + 1
	}
}
