package server

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/url"
	"strings"
	"time"

	"wargame/internal/engine"
)

// 创建请求接受省略和零两种不同语义。拒绝空值、未知键、重复键和非整数。
func parseSettlement(raw json.RawMessage) (*engine.Settlement, bool) {
	if len(raw) == 0 {
		return nil, true
	}
	d := json.NewDecoder(bytes.NewReader(raw))
	if tok, err := d.Token(); err != nil || tok != json.Delim('{') {
		return nil, false
	}
	var rules engine.Settlement
	for d.More() {
		key, err := d.Token()
		if err != nil {
			return nil, false
		}
		var field **int
		switch key {
		case "scoreTarget":
			field = &rules.ScoreTarget
		case "timeLimit":
			field = &rules.TimeLimit
		case "holdMinutes":
			field = &rules.HoldMinutes
		default:
			return nil, false
		}
		// 预览和快照必须能由网页及桌面客户端无损读取。
		if *field != nil || d.Decode(field) != nil || *field == nil || int64(**field) > 1<<53-1 {
			return nil, false
		}
	}
	end, err := d.Token()
	return &rules, err == nil && end == json.Delim('}')
}

// 预览只编码公开规则值，不引用战场视图、席位或战报。
type roomRules struct {
	NationsEnabled  *bool          `json:"nationsEnabled,omitempty"`
	Rules           int            `json:"rules"`
	ScenarioName    string         `json:"scenarioName"`
	VictoryTarget   int            `json:"victoryTarget,omitempty"`
	HasHeadquarters bool           `json:"hasHeadquarters"`
	Settlement      effectiveRules `json:"settlement"`
}

type effectiveRules struct {
	ScoreTarget int `json:"scoreTarget"`
	TimeLimit   int `json:"timeLimit"`
	HoldMinutes int `json:"holdMinutes"`
}

func publicRules(state *engine.State) roomRules {
	out := roomRules{Rules: 5, ScenarioName: state.Name, Settlement: effectiveRules{HoldMinutes: 120}}
	if state.Theater == "east" {
		enabled := state.NationsEnabled()
		out.NationsEnabled = &enabled
	}
	if state.VictoryTarget > 0 {
		out.Rules = 6
		out.VictoryTarget = state.VictoryTarget
		out.Settlement = effectiveRules{ScoreTarget: state.VictoryTarget}
		for i := range state.Cells {
			if state.Cells[i].HQ != "" {
				out.HasHeadquarters = true
				break
			}
		}
	}
	if custom := state.Settlement; custom != nil {
		if custom.ScoreTarget != nil {
			out.Settlement.ScoreTarget = *custom.ScoreTarget
		}
		if custom.TimeLimit != nil {
			out.Settlement.TimeLimit = *custom.TimeLimit
		}
		if custom.HoldMinutes != nil {
			out.Settlement.HoldMinutes = *custom.HoldMinutes
		}
	}
	return out
}

func (s *Server) roomRules(w http.ResponseWriter, req *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	respondError := func(status int, msg string) {
		w.WriteHeader(status)
		_ = json.NewEncoder(w).Encode(map[string]string{"type": "error", "message": msg})
	}
	if !sameOrigin(req) || req.Header.Get("Sec-Fetch-Site") == "cross-site" {
		respondError(http.StatusForbidden, "invalid request")
		return
	}
	values, err := url.ParseQuery(req.URL.RawQuery)
	code := strings.TrimSpace(values.Get("code"))
	if err != nil || len(values) != 1 || len(values["code"]) != 1 || len(code) != 6 ||
		strings.Trim(code, alphabet+strings.ToLower(alphabet)) != "" {
		respondError(http.StatusBadRequest, "invalid request")
		return
	}
	// 预览使用独立令牌桶，查码不占用创建和重连配额，未命中同样计数。
	s.mu.Lock()
	allowed := s.previews.take(time.Now())
	r := s.rooms[strings.ToUpper(code)]
	s.mu.Unlock()
	if !allowed {
		respondError(http.StatusTooManyRequests, "too many requests")
		return
	}
	if r == nil {
		respondError(http.StatusNotFound, "room not found")
		return
	}
	r.mu.Lock()
	if r.solo || r.removed || r.expired() {
		r.mu.Unlock()
		respondError(http.StatusNotFound, "room not found")
		return
	}
	preview := publicRules(r.state)
	r.mu.Unlock()
	_ = json.NewEncoder(w).Encode(preview)
}
