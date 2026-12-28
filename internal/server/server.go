package server

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
	"wargame/internal/engine"
)

const (
	maxRooms       = 128
	maxPlayers     = 8
	maxConnections = 64
	tickInterval   = time.Second
	saveInterval   = 5 * time.Second
	retention      = 7 * 24 * time.Hour
	alphabet       = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
)

// 服务器的锁只管理房间目录、连接和关闭流程。每场战役各自持锁推演。
type Server struct {
	dir       string
	mu        sync.Mutex
	rooms     map[string]*room
	conns     map[*websocket.Conn]struct{}
	pending   int
	joins     bucket
	creates   bucket
	previews  bucket
	stop      chan struct{}
	wg        sync.WaitGroup
	closeOnce sync.Once
}

func New(dataDir string) (*Server, error) {
	if dataDir == "" {
		return nil, errors.New("data directory is required")
	}
	if err := os.MkdirAll(dataDir, 0700); err != nil {
		return nil, err
	}
	s := &Server{
		dir:      dataDir,
		rooms:    make(map[string]*room),
		conns:    make(map[*websocket.Conn]struct{}),
		joins:    newBucket(64, 8),
		creates:  newBucket(16, 0.25),
		previews: newBucket(32, 4),
		stop:     make(chan struct{}),
	}
	if err := s.loadRooms(); err != nil {
		return nil, err
	}
	s.wg.Add(2)
	go s.loop(tickInterval, func(r *room) { r.step() })
	go s.loop(saveInterval, func(r *room) {
		if r.maintain() {
			s.forget(r)
		}
	})
	return s, nil
}

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/health", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		_, _ = w.Write([]byte(`{"ok":true}`))
	})
	mux.HandleFunc("GET /api/scenario", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		_ = json.NewEncoder(w).Encode(engine.DefaultScenario())
	})
	mux.HandleFunc("GET /api/room-rules", s.roomRules)
	mux.HandleFunc("GET /ws", s.socket)
	return mux
}

func (s *Server) loop(interval time.Duration, visit func(*room)) {
	defer s.wg.Done()
	timer := time.NewTicker(interval)
	defer timer.Stop()
	for {
		select {
		case <-s.stop:
			return
		case <-timer.C:
			for _, r := range s.activeRooms() {
				visit(r)
			}
		}
	}
}

func (s *Server) activeRooms() []*room {
	s.mu.Lock()
	defer s.mu.Unlock()
	rooms := make([]*room, 0, len(s.rooms))
	for _, r := range s.rooms {
		rooms = append(rooms, r)
	}
	return rooms
}

// 先阻止新会话，等待所有读写和推演结束，再保存最后状态。
func (s *Server) Close() {
	s.closeOnce.Do(func() {
		s.mu.Lock()
		close(s.stop)
		for conn := range s.conns {
			_ = conn.Close()
		}
		s.mu.Unlock()
		s.wg.Wait()
		for _, r := range s.activeRooms() {
			r.maintain()
		}
	})
}

func (s *Server) forget(r *room) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.rooms[r.code] == r {
		delete(s.rooms, r.code)
	}
}

func makeCode() string {
	var code [6]byte
	_, _ = rand.Read(code[:])
	for i, n := range code {
		code[i] = alphabet[n&31]
	}
	return string(code[:])
}

func (s *Server) create(c *client, req hello) (*room, string) {
	if msg := checkPlayer(req.Name, req.Side); msg != "" {
		return nil, msg
	}
	s.mu.Lock()
	admitted := s.creates.take(time.Now())
	s.mu.Unlock()
	if !admitted {
		return nil, "too many requests"
	}
	var scenario engine.Scenario
	if len(req.Scenario) == 0 {
		scenario = engine.DefaultScenario()
	} else if req.Scenario[0] != '{' || json.Unmarshal(req.Scenario, &scenario) != nil {
		return nil, "invalid scenario"
	}
	options, ok := parseSettlement(req.Settlement)
	if !ok {
		return nil, "invalid settlement"
	}
	state, err := engine.NewWithSettlement(scenario, options)
	if err != nil {
		return nil, err.Error()
	}
	r := &room{dir: s.dir, solo: req.Solo, state: state}
	r.mu.Lock()
	defer r.mu.Unlock()
	s.mu.Lock()
	if len(s.rooms) >= maxRooms {
		s.mu.Unlock()
		return nil, "server busy"
	}
	for {
		r.code = makeCode()
		if s.rooms[r.code] == nil {
			break
		}
	}
	s.rooms[r.code] = r
	s.mu.Unlock()
	if msg := r.admit(c, req); msg != "" {
		r.removed = true
		s.forget(r)
		return nil, msg
	}
	return r, ""
}

func (s *Server) enter(c *client, req hello) (*room, string) {
	req.Name = strings.TrimSpace(req.Name)
	if req.Type == "create" {
		return s.create(c, req)
	}
	if len(req.Settlement) != 0 {
		return nil, "settlement locked"
	}
	if req.Type != "join" && req.Type != "resume" {
		return nil, "invalid request"
	}
	s.mu.Lock()
	r := s.rooms[strings.ToUpper(strings.TrimSpace(req.Code))]
	s.mu.Unlock()
	if r == nil {
		return nil, "room not found"
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	// 两次定时清理之间也禁止重新激活过期房间。
	if r.removed || r.expired() {
		return nil, "room not found"
	}
	if msg := r.admit(c, req); msg != "" {
		return nil, msg
	}
	return r, ""
}

// 令牌桶仅在调用者持锁或连接私有时使用。
type bucket struct {
	capacity, rate, tokens float64
	last                   time.Time
}

func newBucket(capacity, rate float64) bucket {
	return bucket{capacity, rate, capacity, time.Now()}
}

func (b *bucket) take(now time.Time) bool {
	b.tokens = min(b.capacity, b.tokens+now.Sub(b.last).Seconds()*b.rate)
	b.last = now
	if b.tokens < 1 {
		return false
	}
	b.tokens--
	return true
}

func logSaveError(err error) {
	log.Printf("Failed to save room: %v", err)
}
