package server

import (
	"encoding/json"
	"slices"

	"wargame/internal/engine"
)

func (req command) planFields(data []byte) bool {
	return req.Type == "army" && (req.Action == "next-stage" || req.Action == "undo-stage") &&
		validCommandFields(data, "type", "action", "armyId", "expectedPlan", "requestId")
}

// 当前阶段必须带完整队列，后续阶段只允许模式和图线。保留格号零，拒绝空值和重复字段。
func readPlanStage(raw json.RawMessage, cells int, current bool) (engine.ArmyStage, []json.RawMessage, bool) {
	fields := []string{"mode", "line"}
	if current {
		fields = append(fields, "queue")
	}
	var part struct {
		Mode  string
		Line  []*int
		Queue []json.RawMessage
	}
	var empty engine.ArmyStage
	if !validCommandFields(raw, fields...) || json.Unmarshal(raw, &part) != nil ||
		(part.Mode != "attack" && part.Mode != "defend") || len(part.Line) == 0 || len(part.Line) > 96 ||
		(current && (len(part.Queue) == 0 || len(part.Queue) > 3)) {
		return empty, nil, false
	}
	line, ok := armyLine(part.Line)
	if !ok {
		return empty, nil, false
	}
	seen := make(map[int]bool, len(line))
	for _, at := range line {
		if at < 0 || at >= cells || seen[at] {
			return empty, nil, false
		}
		seen[at] = true
	}
	return engine.ArmyStage{Mode: part.Mode, Line: line}, part.Queue, true
}

func samePlanStage(a, b engine.ArmyStage) bool {
	return a.Mode == b.Mode && slices.Equal(a.Line, b.Line)
}

// 在房间锁内用当前席位的阵营核对整份计划。军号不存在和本方计划变化都不暴露敌方信息。
func (r *room) checkExpectedPlan(side string, req command) string {
	if req.ArmyID < 1 || req.ArmyID > 8 {
		return "Invalid army order"
	}
	cells := len(r.state.Cells)
	current, raw, ok := readPlanStage(req.ExpectedPlan, cells, true)
	if !ok {
		return "Invalid army order"
	}
	queue := make([]engine.ArmyStage, len(raw))
	for i, part := range raw {
		queue[i], _, ok = readPlanStage(part, cells, false)
		if !ok {
			return "Invalid army order"
		}
	}
	for i := range r.state.Armies {
		a := &r.state.Armies[i]
		if a.Side != side || a.ID != req.ArmyID {
			continue
		}
		line := a.Front
		if a.Mode == "attack" {
			line = a.Offensive
		}
		if a.Mode == current.Mode && slices.Equal(line, current.Line) && slices.EqualFunc(a.Queue, queue, samePlanStage) {
			return ""
		}
		break
	}
	return "Plan changed"
}
