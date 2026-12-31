package server

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/gorilla/websocket"
)

const (
	helloLimit   = 2 << 20
	commandLimit = 4 << 10
	writeTimeout = 5 * time.Second
	firstTimeout = 15 * time.Second
	readTimeout  = 45 * time.Second
)

type hello struct {
	Type, Name, Side, Code, Token string
	Nation                        string `json:"nation,omitempty"`
	Solo                          bool
	Scenario                      json.RawMessage
	Settlement                    json.RawMessage
}

type command struct {
	actorNation            string
	ExpectedGuns           json.RawMessage `json:"expectedGuns"`
	ExpectedFocusRevision  json.RawMessage `json:"expectedFocusRevision"`
	ExpectedBarrage        json.RawMessage `json:"expectedBarrage"`
	ExpectedAutoUntil      json.RawMessage `json:"expectedAutoUntil"`
	ExpectedRoster         json.RawMessage `json:"expectedRoster"`
	ExpectedManualRevision json.RawMessage `json:"expectedManualRevision"`
	ExpectedArmy           json.RawMessage `json:"expectedArmy"`
	ExpectedPlan           json.RawMessage `json:"expectedPlan"`
	ExpectedSectors        json.RawMessage `json:"expectedSectors"`
	ExpectedArmyIDs        json.RawMessage `json:"expectedArmyIds"`
	Type, UnitID, Action   string
	Target, Speed          *int
	At                     *int      `json:"at"`
	RequestID              requestID `json:"requestId"`
	PreviewID              uint64    `json:"previewId"`
	ArmyID                 int       `json:"armyId"`
	UnitIDs                []string  `json:"unitIds"`
	General                *int      `json:"general"`
	ExpectedReadyAt        *int      `json:"expectedReadyAt"`
	ExpectedRallyAt        *int      `json:"expectedRallyAt"`
	TrainingUntil          *int      `json:"trainingUntil"`
	RallyAt                *int      `json:"rallyAt"`
	BaseLine               []*int    `json:"baseLine"`
	Line                   []*int    `json:"line"`
	Settlement             json.RawMessage
}

func (req command) manualControlFields(data []byte) bool {
	if req.Type != "army" {
		return false
	}
	fields := []string{"type", "action", "armyId", "requestId", "expectedManualRevision"}
	switch req.Action {
	case "return-unit":
		if len(req.UnitIDs) != 1 || req.UnitIDs[0] == "" {
			return false
		}
		fields = append(fields, "unitIds")
	case "pause", "resume":
	default:
		return false
	}
	return validCommandFields(data, fields...)
}

func (req command) isRally() bool {
	return req.Action == "set-rally" || req.Action == "clear-rally"
}

// 通用解码会忽略未知字段，且不能区分某些零值和缺省参数。微调只接受这六个字段各一次。
func validFrontFields(data []byte) bool {
	return validCommandFields(data, "type", "action", "armyId", "baseLine", "line", "requestId")
}

func validCommandFields(data []byte, fields ...string) bool {
	d := json.NewDecoder(bytes.NewReader(data))
	if token, err := d.Token(); err != nil || token != json.Delim('{') {
		return false
	}
	allowed := make(map[string]bool, len(fields))
	for _, field := range fields {
		allowed[field] = true
	}
	for d.More() {
		key, err := d.Token()
		if err != nil {
			return false
		}
		name := key.(string)
		var value json.RawMessage
		if !allowed[name] || d.Decode(&value) != nil {
			return false
		}
		delete(allowed, name)
	}
	return true
}

type requestID int

// 缺省或零表示旧客户端。显式传入时必须是整数，不能用字符串或空值代替。
func (id *requestID) UnmarshalJSON(raw []byte) error {
	n, err := strconv.Atoi(string(raw))
	if err != nil {
		return err
	}
	*id = requestID(n)
	return nil
}

func (req command) receiptID() requestID {
	if req.Type == "order" || req.Type == "tactic" || req.Type == "army" || req.Type == "surrender" || req.Type == "leave" {
		return req.RequestID
	}
	return 0
}

type packet struct {
	data     []byte
	prepared *websocket.PreparedMessage
	final    bool
}

type client struct {
	conn *websocket.Conn
	out  chan packet
	// 补员编号只在这条连接内有效，由房间锁保护。
	reinforcements map[requestID]reinforcementReceipt
	waypoints      *pendingWaypoints
}

// 反向代理可能终止 HTTPS，需保留浏览器访问的原始主机和端口。
func sameOrigin(r *http.Request) bool {
	origins := r.Header.Values("Origin")
	if len(origins) == 0 {
		return true
	}
	if len(origins) != 1 {
		return false
	}
	scheme := "http"
	if r.TLS != nil || r.Header.Get("X-Forwarded-Proto") == "https" {
		scheme = "https"
	}
	return strings.EqualFold(origins[0], scheme+"://"+r.Host)
}

func (s *Server) socket(w http.ResponseWriter, req *http.Request) {
	s.mu.Lock()
	if len(s.conns)+s.pending >= maxConnections || s.stopped() {
		s.mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusServiceUnavailable)
		_, _ = w.Write([]byte(`{"type":"error","message":"server busy"}`))
		return
	}
	s.pending++
	s.wg.Add(1)
	s.mu.Unlock()
	defer s.wg.Done()

	upgrade := websocket.Upgrader{CheckOrigin: sameOrigin, HandshakeTimeout: writeTimeout, EnableCompression: true}
	conn, err := upgrade.Upgrade(w, req, nil)
	s.mu.Lock()
	s.pending--
	if err != nil {
		s.mu.Unlock()
		return
	}
	if s.stopped() {
		s.mu.Unlock()
		_ = conn.Close()
		return
	}
	s.conns[conn] = struct{}{}
	s.mu.Unlock()

	c := &client{conn: conn, out: make(chan packet, 16)}
	done := make(chan struct{})
	go func() {
		defer close(done)
		defer conn.Close()
		c.writeLoop()
	}()
	if id := s.readLoop(c); id != 0 {
		c.finishLeave(id, done)
	} else {
		c.finish("")
	}
	<-done
	s.mu.Lock()
	delete(s.conns, conn)
	s.mu.Unlock()
}

func (s *Server) stopped() bool {
	select {
	case <-s.stop:
		return true
	default:
		return false
	}
}

// 每条连接只有一个网络写入者。队列满时断开慢连接，席位仍可恢复。
func (c *client) enqueue(p packet) {
	select {
	case c.out <- p:
	default:
		_ = c.conn.Close()
	}
}

func (c *client) send(data []byte) { c.enqueue(packet{data: data}) }

func (c *client) sendJSON(message map[string]string) {
	data, _ := json.Marshal(message)
	c.send(data)
}

func (c *client) fail(message string) {
	c.respond(0, message)
}

func (c *client) respond(id requestID, message string) {
	result := struct {
		Type      string    `json:"type"`
		RequestID requestID `json:"requestId,omitempty"`
		Message   string    `json:"message,omitempty"`
	}{Type: "error", RequestID: id, Message: message}
	if message == "" {
		result.Type = "ack"
	}
	data, _ := json.Marshal(result)
	c.send(data)
}

func (c *client) finish(message string) {
	var data []byte
	if message != "" {
		data, _ = json.Marshal(map[string]string{"type": "error", "message": message})
	}
	c.enqueue(packet{data: data, final: true})
}

// 释放已落盘。回执与关闭共用同一末包，由唯一写协程先写回执再关连接。
// 此时已退出房间锁，队列满时可等待写入者腾位，写入者已退出则直接结束。
func (c *client) finishLeave(id requestID, done <-chan struct{}) {
	data, _ := json.Marshal(map[string]any{"type": "left", "requestId": id})
	select {
	case c.out <- packet{data: data, final: true}:
	case <-done:
	}
}

func (c *client) writeLoop() {
	ping := time.NewTicker(readTimeout / 3)
	defer ping.Stop()
	for {
		select {
		case p := <-c.out:
			if p.prepared != nil || len(p.data) > 0 {
				_ = c.conn.SetWriteDeadline(time.Now().Add(writeTimeout))
				// 短回执和带凭据的欢迎消息不压缩。快照按连接协商结果发送。
				c.conn.EnableWriteCompression(p.prepared != nil || len(p.data) >= 1024)
				var err error
				if p.prepared != nil {
					err = c.conn.WritePreparedMessage(p.prepared)
				} else {
					err = c.conn.WriteMessage(websocket.TextMessage, p.data)
				}
				if err != nil {
					return
				}
			}
			if p.final {
				_ = c.conn.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(websocket.CloseNormalClosure, ""), time.Now().Add(writeTimeout))
				return
			}
		case <-ping.C:
			if err := c.conn.WriteControl(websocket.PingMessage, nil, time.Now().Add(writeTimeout)); err != nil {
				return
			}
		}
	}
}

// 仅成功释放席位时返回请求编号，零延续旧客户端的无回执关闭流程。
func (s *Server) readLoop(c *client) (leftID requestID) {
	conn := c.conn
	limit := int64(helloLimit)
	conn.SetReadLimit(limit)
	_ = conn.SetReadDeadline(time.Now().Add(firstTimeout))
	commands := newBucket(24, 10)
	var r *room
	for {
		kind, reader, err := conn.NextReader()
		if err != nil {
			return
		}
		// 连接限制约束线上帧，解压后的消息也必须有相同的大小边界。
		data, err := io.ReadAll(io.LimitReader(reader, limit+1))
		if err != nil {
			return
		}
		if int64(len(data)) > limit || r != nil && len(data) > commandLimit &&
			(kind != websocket.TextMessage || !largeArmyCommand(data)) {
			_ = conn.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(websocket.CloseMessageTooBig, ""), time.Now().Add(writeTimeout))
			return
		}
		if !commands.take(time.Now()) {
			var req command
			if r != nil && kind == websocket.TextMessage {
				_ = json.Unmarshal(data, &req)
			}
			c.respond(req.receiptID(), "too many requests")
			return
		}
		if kind != websocket.TextMessage || !utf8.Valid(data) {
			c.fail("invalid request")
			continue
		}
		if r == nil {
			s.mu.Lock()
			allowed := s.joins.take(time.Now())
			s.mu.Unlock()
			if !allowed {
				c.fail("too many requests")
				return
			}
			var req hello
			if err := json.Unmarshal(data, &req); err != nil {
				c.fail("invalid request")
				continue
			}
			var msg string
			r, msg = s.enter(c, req)
			if msg != "" {
				c.fail(msg)
				continue
			}
			defer r.disconnect(c)
			limit = armyCommandLimit
			conn.SetReadLimit(limit)
			extend := func(string) error { return conn.SetReadDeadline(time.Now().Add(readTimeout)) }
			conn.SetPongHandler(extend)
			_ = extend("")
			continue
		}
		var req command
		decodeErr := json.Unmarshal(data, &req)
		// 预览独立应答，不进入军令、回执或广播流程。
		if req.Type == "march-preview" {
			if !r.sendMarchPreview(c, data) {
				return
			}
			continue
		}
		if decodeErr != nil {
			c.respond(req.receiptID(), "invalid request")
			continue
		}
		if req.ExpectedGuns != nil && !req.gunFields(data) {
			c.respond(req.receiptID(), "Invalid army order")
			continue
		}
		if req.ExpectedFocusRevision != nil && !req.focusFields(data) {
			c.respond(req.receiptID(), "invalid request")
			continue
		}
		if req.Type == "ping" && !validCommandFields(data, "type", "at") {
			c.fail("invalid request")
			continue
		}
		if req.Action == "cancel-barrage" || req.ExpectedBarrage != nil {
			if req.Type != "tactic" || req.Action != "cancel-barrage" ||
				!validCommandFields(data, "type", "action", "unitId", "target", "expectedBarrage", "requestId") {
				c.respond(req.receiptID(), "invalid request")
				continue
			}
		}
		if req.Action == "retarget-barrage" || req.ExpectedAutoUntil != nil {
			if req.Type != "tactic" || req.Action != "retarget-barrage" ||
				!validCommandFields(data, "type", "action", "unitId", "target", "expectedAutoUntil", "requestId") {
				c.respond(req.receiptID(), "invalid request")
				continue
			}
		}
		if (req.ExpectedRoster != nil || req.Action == "join-free") && !req.rosterFields(data) {
			c.respond(req.receiptID(), "Invalid army order")
			continue
		}
		if req.ExpectedManualRevision != nil && !req.manualControlFields(data) {
			c.respond(req.receiptID(), "Invalid army order")
			continue
		}
		if (req.ExpectedArmy != nil || req.Type == "army" && req.Action == "clear") && !req.armyFields(data) {
			c.respond(req.receiptID(), "Invalid army order")
			continue
		}
		if req.ExpectedPlan != nil && !req.planFields(data) {
			c.respond(req.receiptID(), "Invalid army order")
			continue
		}
		if req.ExpectedSectors != nil && !req.organizeFields(data) {
			c.respond(req.receiptID(), "Invalid army order")
			continue
		}
		if req.ExpectedArmyIDs != nil && !req.sectorFields(data) {
			c.respond(req.receiptID(), "Invalid army order")
			continue
		}
		if req.Action == "preview-waypoints" || req.Action == "commit-waypoints" ||
			req.Action == "preview-march" || req.Action == "commit-march" || req.PreviewID != 0 {
			if !req.validWaypointFields(data) {
				c.respond(req.receiptID(), "Invalid batch")
				continue
			}
		}
		if req.Action == "edit-front" || req.BaseLine != nil {
			if req.Type != "army" || req.Action != "edit-front" || !validFrontFields(data) {
				c.respond(req.receiptID(), "Invalid army order")
				continue
			}
		}
		if req.isRally() || req.TrainingUntil != nil || req.RallyAt != nil || req.ExpectedReadyAt != nil || req.ExpectedRallyAt != nil {
			fields := []string{"type", "action", "unitId", "target", "trainingUntil", "requestId"}
			// 新端必须成对提交快照。缺项或显式空值不进入白名单。
			if req.ExpectedReadyAt != nil && req.ExpectedRallyAt != nil {
				fields = append(fields, "expectedReadyAt", "expectedRallyAt")
			}
			if req.Action == "set-rally" {
				fields = append(fields, "rallyAt")
			}
			if !req.isRally() || req.Type != "tactic" || !validCommandFields(data, fields...) {
				c.respond(req.receiptID(), "invalid request")
				continue
			}
		}
		removed, msg := r.command(c, req)
		if removed {
			s.forget(r)
		}
		if msg != "" {
			if msg == "session replaced" {
				return
			}
			c.respond(req.receiptID(), msg)
		} else if req.Type == "leave" {
			return req.RequestID
		}
	}
}
