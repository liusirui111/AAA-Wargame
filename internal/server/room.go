package server

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"maps"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/gorilla/websocket"
	"wargame/internal/engine"
)

type room struct {
	focusStamps          map[string]map[int]focusStamp
	commandReports       map[string][]commandReport
	rosters              map[string]*rosterRevisions
	manualRevisions      map[string]map[int]manualRevision
	mu                   sync.Mutex
	dir, code, hostID    string
	solo, removed, dirty bool
	speed                int
	seats                []seat
	state                *engine.State
	lastActive           time.Time
}

// 只把凭证摘要写入存档。连接对象属于当前进程，不参与序列化。
type seat struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Side   string `json:"side"`
	Nation string `json:"nation,omitempty"`
	Digest string `json:"digest"`
	conn   *client
	// 地图信号按席位冷却，接管或重连沿用，不写入存档。
	lastPing time.Time
	// 意愿仅在本次连接期间有效，不写入存档。
	voted bool
}

func checkPlayer(name, side string) string {
	if name == "" || utf8.RuneCountInString(name) > 20 || strings.IndexFunc(name, unicode.IsControl) >= 0 {
		return "invalid name"
	}
	if side != "blue" && side != "red" {
		return "invalid side"
	}
	return ""
}

func digest(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

// 下列房间内的成员变更都在房间锁内完成，写盘成功后才向客户端确认。
func (r *room) admit(c *client, req hello) string {
	var current *seat
	token := req.Token
	if req.Type == "resume" {
		hash := digest(token)
		for i := range r.seats {
			if r.seats[i].Digest == hash {
				current = &r.seats[i]
				break
			}
		}
		if current == nil {
			return "invalid session"
		}
	} else {
		if req.Type == "join" && r.solo {
			return "solo room"
		}
		if msg := checkPlayer(req.Name, req.Side); msg != "" {
			return msg
		}
		enabled := r.state.NationsEnabled()
		if enabled && req.Side == "blue" && req.Nation == "" {
			req.Nation = "russia"
		}
		if !validSeatNation(enabled, req.Side, req.Nation) {
			return "invalid nation"
		}
		if len(r.seats) >= maxPlayers {
			return "room is full"
		}
		token = rand.Text()
		id := rand.Text()
		r.seats = append(r.seats, seat{ID: id, Name: req.Name, Side: req.Side, Nation: req.Nation, Digest: digest(token)})
		current = &r.seats[len(r.seats)-1]
		if req.Type == "create" {
			r.hostID = id
		}
	}
	previous := current.conn
	current.conn = c
	if err := r.save(); err != nil {
		current.conn = previous
		if req.Type != "resume" {
			r.seats = r.seats[:len(r.seats)-1]
		}
		logSaveError(err)
		return "storage error"
	}
	if req.Type != "resume" || previous != nil {
		r.clearVotes(current.Side)
	}
	if previous != nil {
		previous.finish("session replaced")
	}
	c.sendJSON(map[string]string{"type": "welcome", "code": r.code, "id": current.ID, "token": token})
	r.broadcast()
	return ""
}

func (r *room) online() bool {
	for _, p := range r.seats {
		if p.conn != nil {
			return true
		}
	}
	return false
}

func (r *room) disconnect(c *client) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for i, p := range r.seats {
		if p.conn != c {
			continue
		}
		r.seats[i].conn = nil
		r.clearVotes(p.Side)
		if r.hostID == p.ID {
			r.speed = 0
		}
		empty := !r.online()
		if empty {
			r.lastActive = time.Now().UTC()
		}
		if r.hostID == p.ID || empty {
			r.dirty = true
			r.flush()
		}
		r.broadcast()
		return
	}
}

func (r *room) leave(i int) string {
	if len(r.seats) == 1 {
		if err := r.remove(); err != nil {
			logSaveError(err)
			return "storage error"
		}
		r.seats = nil
		return ""
	}
	oldSeats, oldHost, oldSpeed, last := r.seats, r.hostID, r.speed, r.lastActive
	r.seats = slices.Delete(slices.Clone(r.seats), i, i+1)
	if oldSeats[i].ID == oldHost {
		r.speed = 0
		r.hostID = r.seats[0].ID
		for _, p := range r.seats {
			if p.conn != nil {
				r.hostID = p.ID
				break
			}
		}
	}
	if !r.online() {
		r.lastActive = time.Now().UTC()
	}
	if err := r.save(); err != nil {
		r.seats, r.hostID, r.speed, r.lastActive = oldSeats, oldHost, oldSpeed, last
		logSaveError(err)
		return "storage error"
	}
	r.clearVotes(oldSeats[i].Side)
	r.broadcast()
	return ""
}

// 每次操作都核对当前连接，避免旧会话在被替换后仍能发令或释放新会话的席位。
func (r *room) command(c *client, req command) (bool, string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	i := slices.IndexFunc(r.seats, func(p seat) bool { return p.conn == c })
	if i < 0 {
		return false, "session replaced"
	}
	p := r.seats[i]
	if len(req.Settlement) != 0 || req.Type == "settlement" {
		return false, "settlement locked"
	}
	if req.Type == "leave" {
		msg := r.leave(i)
		return r.removed, msg
	}
	if req.Type == "army" || req.Type == "order" || req.Type == "tactic" {
		req.actorNation = p.Nation
		if !r.nationAllows(p, req) {
			return false, "Not your nation"
		}
	}
	if req.Type == "tactic" && req.Action == "reinforce" {
		return false, r.reinforce(c, p.Side, req)
	}
	if r.state.Winner != "" {
		return false, "game over"
	}
	switch req.Type {
	case "ping":
		return false, r.teamPing(i, req.At, time.Now())
	case "surrender":
		return false, r.surrender(i, req)
	case "speed":
		if p.ID != r.hostID {
			return false, "host only"
		}
		if req.Speed == nil || *req.Speed < 0 || *req.Speed > 32 {
			return false, "invalid speed"
		}
		r.speed = *req.Speed
	case "order", "tactic", "army":
		if req.Action == "preview-waypoints" || req.Action == "preview-march" {
			return false, r.previewWaypoints(c, p.Side, req)
		}
		// 单兵和续站会原地撤销旧版本。先在锁内复制本方版本，成功广播后只回传本次变化。
		var before map[string]manualRevision
		if req.RequestID != 0 {
			before = maps.Clone(r.rosters[p.Side].Units)
		}
		var msg string
		if req.Action == "commit-waypoints" || req.Action == "commit-march" {
			msg = r.commitWaypoints(c, p.Side, req)
		} else {
			msg = r.issue(p.Side, req)
		}
		if msg != "" {
			return false, msg
		}
		r.recordCommand(p, req)
		r.dirty = true
		// 旧版命令需要双端同步。可追踪的命令只同步给同阵营，避免对手从收包时间推断调动。
		// 军令即使未带编号，也不能通知敌方有编组或计划变化。
		if req.Type == "army" || req.isRally() || req.Action == "retarget-barrage" || req.Action == "cancel-barrage" || req.RequestID != 0 {
			r.sendViews(p.Side)
			if req.RequestID != 0 {
				c.acknowledgeOrder(req.RequestID, before, r.rosters[p.Side].Units)
			}
		} else {
			r.broadcast()
		}
		return false, ""
	default:
		return false, "invalid request"
	}
	r.broadcast()
	return false, ""
}

// 阵营始终取自当前席位。编组及图线交给引擎一次性裁决，避免逐支下令留下半份计划。
func (r *room) issue(side string, req command) string {
	if req.ExpectedGuns != nil {
		if msg := r.checkGuns(side, req); msg != "" {
			return msg
		}
	}
	var err error
	if req.Type == "army" {
		// 同一把房间锁内核对同方手操修订号，再交给原军令处理归队、恢复或暂停。
		if req.ExpectedFocusRevision != nil {
			if msg := r.checkFocus(side, req); msg != "" {
				return msg
			}
		}
		if req.ExpectedRoster != nil {
			if msg := r.checkRoster(side, req); msg != "" {
				return msg
			}
		}
		if req.ExpectedManualRevision != nil {
			var expected manualRevision
			if req.ArmyID < 1 || req.ArmyID > 8 || json.Unmarshal(req.ExpectedManualRevision, &expected) != nil {
				return "Invalid army order"
			}
			if expected != r.manualRevisions[side][req.ArmyID] {
				return "Plan changed"
			}
		}
		if req.ExpectedArmy != nil {
			if msg := r.checkExpectedArmy(side, req); msg != "" {
				return msg
			}
		}
		if req.ExpectedPlan != nil {
			if msg := r.checkExpectedPlan(side, req); msg != "" {
				return msg
			}
		}
		if req.ExpectedSectors != nil {
			if msg := r.checkOrganizeSectors(side, req); msg != "" {
				return msg
			}
		}
		if req.ExpectedArmyIDs != nil {
			if msg := r.checkSectorSelection(side, req); msg != "" {
				return msg
			}
		}
		// 单支归队只通过成员列表指定部队，不能混入单兵命令或将领参数。
		if req.Action == "return-unit" && (req.UnitID != "" || req.Target != nil || req.Speed != nil || req.General != nil) {
			return "Invalid army order"
		}
		order := engine.ArmyOrder{Nation: req.actorNation, ArmyID: req.ArmyID, Action: req.Action, UnitIDs: req.UnitIDs}
		if req.General != nil {
			order.General = *req.General
		} else if req.Action == "appoint" {
			return "Invalid general"
		}
		var ok bool
		if order.Line, ok = armyLine(req.Line); !ok {
			return "Invalid line"
		}
		if order.BaseLine, ok = armyLine(req.BaseLine); !ok {
			return "Invalid line"
		}
		// 仅在实际接收新成员成功后更新目标军号，防止同一成员在军外改令后带回新路线。
		added := req.Action == "join-free"
		if req.Action == "assign" {
			for _, a := range r.state.Armies {
				if a.Side == side && a.ID == req.ArmyID {
					for _, id := range req.UnitIDs {
						if !slices.Contains(a.Members, id) {
							added = true
							break
						}
					}
					break
				}
			}
		}
		err = r.state.CommandArmy(side, order)
		// 旧客户端也会改令。即使重设相同目标，也要使此前发出的集火版本失效。
		if err == nil && (req.Action == "focus-fire" || req.Action == "clear-focus") {
			delete(r.focusStamps[side], req.ArmyID)
		}
		// 即使原样重画也会重置路线，旧清除请求不得覆盖这次新令。
		if err == nil && (added || req.Action == "attack" || req.Action == "defend") {
			r.bumpManualRevision(side, req.ArmyID)
		}
	} else {
		if req.Target == nil || req.UnitID == "" || req.Type == "tactic" && req.Action == "" {
			return "invalid request"
		}
		if req.Action == "cancel-barrage" || req.ExpectedBarrage != nil {
			if msg := r.checkCancelBarrage(side, req); msg != "" {
				return msg
			}
			// 自动校射只关闭自动开关，手动校射按原规则解除并更新手操版本。
			req.Action = "cancel"
		}
		if req.Action == "retarget-barrage" || req.ExpectedAutoUntil != nil {
			if msg := r.checkRetargetBarrage(side, req); msg != "" {
				return msg
			}
			// 仅对当前校射复用原炮击流程，保留手操、版本更新及射程检查。
			req.Action = "barrage"
		}
		manualArmyID, manualOrder := r.manualArmy(side, req)
		if req.Type == "order" {
			err = r.state.Order(side, req.UnitID, *req.Target)
		} else if req.isRally() {
			if req.UnitID != "town" || req.TrainingUntil == nil || *req.TrainingUntil <= 0 || (req.Action == "set-rally") != (req.RallyAt != nil) {
				return "invalid request"
			}
			if msg := r.checkRallySnapshot(side, req); msg != "" {
				return msg
			}
			err = r.state.SetRally(side, *req.Target, *req.TrainingUntil, req.RallyAt)
		} else {
			err = r.state.Tactic(side, req.UnitID, req.Action, *req.Target)
		}
		if err == nil && manualOrder {
			r.invalidateUnitOrder(side, req.UnitID)
			if manualArmyID != 0 {
				r.bumpManualRevision(side, manualArmyID)
			}
		}
	}
	if err != nil {
		return err.Error()
	}
	return ""
}

// 格号零和将领卸任编号零都有效，不能把空值解成零。
func armyLine(raw []*int) ([]int, bool) {
	if raw == nil {
		return nil, true
	}
	line := make([]int, len(raw))
	for i, at := range raw {
		if at == nil {
			return nil, false
		}
		line[i] = *at
	}
	return line, true
}

func (r *room) step() {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.removed || r.speed == 0 || r.state.Winner != "" {
		return
	}
	aiSide := ""
	nations := r.state.NationsEnabled()
	if r.solo && !nations {
		aiSide = "red"
		if r.seats[0].Side == "red" {
			aiSide = "blue"
		}
	}
	for range r.speed {
		if nations && r.state.Minute%10 == 0 {
			r.planUnattended(r.state.PlanNation)
		}
		r.state.Step(aiSide)
		r.dirty = true
		if r.state.Winner != "" {
			r.speed = 0
			r.clearVotes("")
			r.flush()
			break
		}
	}
	r.broadcast()
}

func (r *room) broadcast() {
	r.sendViews("")
}

// 每个阵营的全量快照只编码一次。只投递不可变字节，实际写网络时不占用房间锁。
func (r *room) sendViews(side string) {
	if !r.online() {
		return
	}
	type player struct {
		ID     string `json:"id"`
		Name   string `json:"name"`
		Side   string `json:"side"`
		Nation string `json:"nation,omitempty"`
		Online bool   `json:"online"`
	}
	players := make([]player, len(r.seats))
	recipients := make(map[string][]*client, 2)
	for i, p := range r.seats {
		players[i] = player{p.ID, p.Name, p.Side, p.Nation, p.conn != nil}
		if p.conn != nil && (side == "" || p.Side == side) {
			recipients[p.Side] = append(recipients[p.Side], p.conn)
		}
	}
	for team, clients := range recipients {
		view := map[string]any{
			"type": "state", "code": r.code, "hostId": r.hostID, "solo": r.solo,
			"speed": r.speed, "players": players, "state": r.commandView(team), "rules": 5,
		}
		view["rosterRevisions"] = r.rosterView(team)
		if revisions := r.focusRevisionView(team); len(revisions) > 0 {
			view["focusRevisions"] = revisions
		}
		if revisions := r.manualRevisionView(team); len(revisions) > 0 {
			view["manualRevisions"] = revisions
		}
		if r.state.VictoryTarget > 0 {
			view["rules"] = 6
		}
		var votes []string
		for _, p := range r.seats {
			if p.Side == team && p.voted {
				votes = append(votes, p.ID)
			}
		}
		if len(votes) > 0 {
			view["surrenderVotes"] = votes
		}
		data, err := json.Marshal(view)
		msg := packet{data: data}
		// 同阵营多人共用一份预制消息，实际压缩在网络写入协程中进行。
		if err == nil && len(clients) > 1 {
			msg.prepared, err = websocket.NewPreparedMessage(websocket.TextMessage, data)
			msg.data = nil
		}
		for _, c := range clients {
			if err != nil {
				c.finish("invalid scenario")
				continue
			}
			c.enqueue(msg)
		}
	}
}

// 在房间锁内核对同方训练批次。失守、无批次和非法城镇仍由引擎按原顺序拒绝。
func (r *room) checkRallySnapshot(side string, req command) string {
	if req.ExpectedReadyAt == nil && req.ExpectedRallyAt == nil {
		return ""
	}
	if req.ExpectedReadyAt == nil || req.ExpectedRallyAt == nil || *req.ExpectedReadyAt <= 0 || *req.ExpectedRallyAt < -1 || *req.ExpectedRallyAt >= len(r.state.Cells) {
		return "invalid request"
	}
	for _, m := range r.state.Musters {
		if m.Side != side || m.At != *req.Target || m.Until != *req.TrainingUntil || r.state.Cells[m.At].Owner != side {
			continue
		}
		// 城镇重夺后不同兵种可能同分钟完训，冷却截止时间可区分征兵起点。
		if m.ReadyAt != *req.ExpectedReadyAt {
			return "Training changed"
		}
		current := -1
		if m.RallyAt != nil {
			current = *m.RallyAt
		}
		same := req.RallyAt == nil && m.RallyAt == nil || req.RallyAt != nil && m.RallyAt != nil && *req.RallyAt == current
		if current != *req.ExpectedRallyAt && !same {
			return "Rally changed"
		}
		break
	}
	return ""
}
