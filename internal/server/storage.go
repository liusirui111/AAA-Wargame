package server

import (
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"

	"wargame/internal/engine"
)

// 最大地图有 6144 格，存档还要容纳 64 支部队各自的完整路线、情报和战报。
const maxSaveSize = 4 << 20
const snapshotVersion = 2

// 速度和在线状态不写入存档，重启后必须由房主恢复推演。
type snapshot struct {
	Version    int           `json:"version"`
	Code       string        `json:"code"`
	HostID     string        `json:"hostId"`
	Solo       bool          `json:"solo"`
	Seats      []seat        `json:"seats"`
	LastActive time.Time     `json:"lastActive"`
	State      *engine.State `json:"state"`
}

func (s *Server) loadRooms() error {
	entries, err := os.ReadDir(s.dir)
	if err != nil {
		return err
	}
	for _, entry := range entries {
		code, ok := strings.CutSuffix(entry.Name(), ".json")
		if !ok || len(code) != 6 || strings.Trim(code, alphabet) != "" {
			continue
		}
		if !entry.Type().IsRegular() {
			return fmt.Errorf("unexpected room file type: %s", entry.Name())
		}
		path := filepath.Join(s.dir, entry.Name())
		saved, err := loadSnapshot(path, code)
		if err != nil {
			return fmt.Errorf("cannot load room %s: %w", code, err)
		}
		if time.Since(saved.LastActive) >= retention {
			if err := os.Remove(path); err != nil {
				return err
			}
			continue
		}
		if len(s.rooms) >= maxRooms {
			return errors.New("room storage exceeds capacity")
		}
		saved.State.UpdateIntel()
		s.rooms[code] = &room{
			dir: s.dir, code: code, hostID: saved.HostID, solo: saved.Solo,
			seats: saved.Seats, lastActive: saved.LastActive, state: saved.State,
		}
	}
	return nil
}

func loadSnapshot(path, code string) (snapshot, error) {
	var saved snapshot
	file, err := os.Open(path)
	if err != nil {
		return saved, err
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, maxSaveSize+1))
	if err != nil {
		return saved, err
	}
	if len(data) > maxSaveSize {
		return saved, errors.New("room file too large")
	}
	if err := json.Unmarshal(data, &saved); err != nil {
		return saved, err
	}
	if saved.Code != code || saved.LastActive.IsZero() || len(saved.Seats) == 0 || len(saved.Seats) > maxPlayers || saved.Solo && len(saved.Seats) != 1 {
		return saved, errors.New("invalid room metadata")
	}
	ids, hashes := map[string]bool{}, map[string]bool{}
	nations := saved.State != nil && saved.State.NationsEnabled()
	for _, p := range saved.Seats {
		if !validSeatNation(nations, p.Side, p.Nation) {
			return saved, errors.New("invalid saved nation")
		}
		if p.ID == "" || ids[p.ID] || checkPlayer(p.Name, p.Side) != "" || strings.TrimSpace(p.Name) != p.Name {
			return saved, errors.New("invalid saved player")
		}
		if _, err := hex.DecodeString(p.Digest); err != nil || len(p.Digest) != 64 || hashes[p.Digest] {
			return saved, errors.New("invalid saved session")
		}
		ids[p.ID], hashes[p.Digest] = true, true
	}
	if !ids[saved.HostID] {
		return saved, errors.New("invalid saved host")
	}
	if saved.Version < 0 || saved.Version > snapshotVersion {
		return saved, errors.New("unsupported room version")
	}
	// 旧存档没有记录战报受众，无法判断当时谁看到了敌情。保留原文，仅供存档使用。
	if saved.Version < snapshotVersion && saved.State != nil {
		for i, event := range saved.State.Events {
			if event.Audience == "" {
				saved.State.Events[i].Audience = "private"
			}
		}
	}
	// 旧档没有军费。先由引擎初始化，再统一校验双方余额与战场状态。
	if saved.State != nil && saved.State.Funds == nil {
		saved.State.InitFunds()
	}
	return saved, engine.ValidateState(saved.State)
}

func (r *room) path() string { return filepath.Join(r.dir, r.code+".json") }

func (r *room) save() error {
	return r.saveState(r.state)
}

// 同目录创建临时文件，同步并关闭之后才替换旧版本。
func (r *room) saveState(state *engine.State) error {
	last := r.lastActive
	if r.online() {
		last = time.Now().UTC()
	}
	data, err := json.Marshal(snapshot{
		Version: snapshotVersion, Code: r.code, HostID: r.hostID, Solo: r.solo,
		Seats: r.seats, LastActive: last, State: state,
	})
	if err != nil {
		return err
	}
	if len(data) > maxSaveSize {
		return errors.New("room file too large")
	}
	file, err := os.CreateTemp(r.dir, ".room-*.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	_, err = file.Write(data)
	if err == nil {
		err = file.Sync()
	}
	closeErr := file.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	if err := os.Rename(file.Name(), r.path()); err != nil {
		return err
	}
	r.lastActive = last
	r.dirty = false
	return nil
}

func (r *room) remove() error {
	if err := os.Remove(r.path()); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	r.removed = true
	r.speed = 0
	return nil
}

// 自动存档失败时保留内存状态并暂停，下一轮仍要写入尚未保存的进度。
func (r *room) flush() {
	if err := r.save(); err != nil {
		logSaveError(err)
		r.speed = 0
		for _, p := range r.seats {
			if p.conn != nil {
				p.conn.fail("storage error")
			}
		}
	}
}

func (r *room) expired() bool {
	return !r.online() && time.Since(r.lastActive) >= retention
}

func (r *room) maintain() bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.removed {
		return true
	}
	if r.expired() {
		if err := r.remove(); err != nil {
			logSaveError(err)
		}
		return r.removed
	}
	if r.dirty || r.online() && time.Since(r.lastActive) >= time.Hour {
		running := r.speed != 0
		r.flush()
		if running && r.speed == 0 {
			r.broadcast()
		}
	}
	return false
}
