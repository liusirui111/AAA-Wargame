//go:build desktop

package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"wargame/internal/engine"
)

var roomCode = regexp.MustCompile(`^[A-HJ-NP-Za-hj-np-z2-9]{6}$`)

// 只重编码入房前公开的字段。用指针区分显式关闭、没有中枢和缺失字段。
type publicRoomRules struct {
	NationsEnabled  *bool             `json:"nationsEnabled,omitempty"`
	Rules           int               `json:"rules"`
	ScenarioName    string            `json:"scenarioName"`
	VictoryTarget   int               `json:"victoryTarget,omitempty"`
	HasHeadquarters *bool             `json:"hasHeadquarters"`
	Settlement      engine.Settlement `json:"settlement"`
}

func (p publicRoomRules) valid() bool {
	if strings.TrimSpace(p.ScenarioName) == "" || p.HasHeadquarters == nil {
		return false
	}
	if !(p.Rules == 5 && p.VictoryTarget == 0 || p.Rules == 6 && p.VictoryTarget > 0) {
		return false
	}
	for _, n := range []*int{p.Settlement.ScoreTarget, p.Settlement.TimeLimit, p.Settlement.HoldMinutes} {
		if n == nil || *n < 0 || *n > 1<<53-1 {
			return false
		}
	}
	return true
}

func previewError(w http.ResponseWriter, status int) {
	message := "room rules unavailable"
	switch status {
	case http.StatusBadRequest, http.StatusForbidden, http.StatusMethodNotAllowed:
		message = "invalid request"
	case http.StatusNotFound:
		message = "room not found"
	case http.StatusTooManyRequests:
		message = "too many requests"
	case http.StatusGatewayTimeout:
		message = "room rules timeout"
	}
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]string{"type": "error", "message": message})
}

func onlineRoomRules(local string, transport http.RoundTripper) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		if r.Method != http.MethodGet {
			w.Header().Set("Allow", "GET")
			previewError(w, http.StatusMethodNotAllowed)
			return
		}
		origin, site := r.Header.Get("Origin"), r.Header.Get("Sec-Fetch-Site")
		if len(r.Header.Values("Origin")) > 1 || origin != "" && origin != local || site != "" && site != "same-origin" {
			previewError(w, http.StatusForbidden)
			return
		}
		query, err := url.ParseQuery(r.URL.RawQuery)
		code := strings.TrimSpace(query.Get("code"))
		if r.URL.EscapedPath() != "/online/room-rules" || r.URL.IsAbs() || r.ContentLength != 0 ||
			r.Header.Get("Upgrade") != "" || err != nil || len(query) != 1 || len(query["code"]) != 1 || !roomCode.MatchString(code) {
			previewError(w, http.StatusBadRequest)
			return
		}

		// 本机请求需携带启动凭据。重新构造上游请求，仅传规范房码，单次往返禁止跟随重定向。
		ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
		defer cancel()
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, publicGame+"api/room-rules?code="+strings.ToUpper(code), nil)
		if err != nil {
			previewError(w, http.StatusInternalServerError)
			return
		}
		req.Header.Set("Accept", "application/json")
		resp, err := transport.RoundTrip(req)
		if err != nil {
			if errors.Is(err, context.DeadlineExceeded) {
				previewError(w, http.StatusGatewayTimeout)
			} else {
				previewError(w, http.StatusBadGateway)
			}
			return
		}
		defer resp.Body.Close()
		switch resp.StatusCode {
		case http.StatusBadRequest, http.StatusForbidden, http.StatusNotFound, http.StatusTooManyRequests:
			previewError(w, resp.StatusCode)
			return
		case http.StatusOK:
		default:
			previewError(w, http.StatusBadGateway)
			return
		}
		const maxBytes = 4096
		kind, _, _ := mime.ParseMediaType(resp.Header.Get("Content-Type"))
		var preview publicRoomRules
		data, err := io.ReadAll(io.LimitReader(resp.Body, maxBytes+1))
		if kind != "application/json" || err != nil || len(data) > maxBytes ||
			json.Unmarshal(data, &preview) != nil || !preview.valid() {
			previewError(w, http.StatusBadGateway)
			return
		}
		_ = json.NewEncoder(w).Encode(preview)
	})
}
