package server

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"wargame/internal/engine"
)

func TestSettlementPreviewLimitAndExpiry(t *testing.T) {
	r := storedRoom(t)
	r.lastActive = time.Now().Add(-retention)
	s := &Server{rooms: map[string]*room{r.code: r}, previews: newBucket(2, 0), joins: newBucket(5, 0)}
	h := s.Handler()
	preview := func(code string, want int) {
		t.Helper()
		res := httptest.NewRecorder()
		h.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/api/room-rules?code="+code, nil))
		if res.Code != want {
			t.Fatalf("expected status %d, got %d", want, res.Code)
		}
	}
	preview(r.code, 404)
	preview("BCD234", 404)
	preview(r.code, 429)
	if !r.expired() || r.removed || r.dirty || r.speed != 0 || s.joins.tokens != 5 {
		t.Fatal("preview reactivated a room or consumed join capacity")
	}
}

func TestSettlementPausedClockAndScoredDeadline(t *testing.T) {
	r := votingRoom(t)
	m := r.state.Scenario
	m.VictoryTarget = 0
	m.Cells[1].Owner = "red"
	// 测试房间已计算开局补给，重新创建剧本时须去掉推演生成的断供标记。
	for i := range m.Units {
		m.Units[i].CutOff = false
	}
	limit, off := 5, 0
	state, err := engine.NewWithSettlement(m, &engine.Settlement{TimeLimit: &limit, HoldMinutes: &off})
	if err != nil {
		t.Fatal(err)
	}
	r.state, r.speed = state, 0
	for range 10 {
		r.step()
	}
	if r.state.Minute != 0 || r.state.Winner != "" {
		t.Fatal("paused clock reached the deadline")
	}
	r.speed = 8
	r.step()
	if r.speed != 0 || r.state.Minute != limit || r.state.Winner != "red" || r.state.HoldMinutes != 0 || r.state.Surrendered != "" {
		t.Fatal("failed to resolve by controlled points at the deadline")
	}
	stored, err := loadSnapshot(r.path(), r.code)
	if err != nil || stored.State.Winner != "red" || stored.State.Minute != limit || stored.State.Settlement == nil {
		t.Fatalf("missing deadline save: %v", err)
	}
}
