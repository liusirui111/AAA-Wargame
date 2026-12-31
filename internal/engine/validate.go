package engine

import (
	"errors"
	"math"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"
)

var unitID = regexp.MustCompile("^[A-Za-z0-9_-]{1,48}$")

func validText(s string, limit int) bool {
	return utf8.ValidString(s) && utf8.RuneCountInString(s) <= limit &&
		strings.TrimSpace(s) != "" && strings.IndexFunc(s, unicode.IsControl) < 0
}

// Validate 校验开局剧本，双方都要有能参战的部队。
func Validate(m Scenario) error {
	if err := m.validateBoard(); err != nil {
		return err
	}
	if m.elimination() != "" {
		return errors.New("Both sides require units")
	}
	for _, u := range m.Units {
		if u.HP != 100 || u.Morale != 100 || u.Supply != 100 || u.XP != 0 || u.General != 0 || len(u.Path) != 0 || u.Fighting ||
			u.Disruption != 0 || u.RegroupUntil != 0 || u.Routed || u.RoutTurned || u.RoutTo != nil ||
			u.Stance != "" || u.Until != 0 || u.ReadyAt != 0 || u.CutOff || u.AutoBarrage || u.AutoAim ||
			(u.Aim != 0 && u.Aim != -1) {
			return errors.New("Invalid unit")
		}
	}
	if m.VictoryTarget > 0 {
		return m.validateOpening(m.VictoryTarget)
	}
	return nil
}

func (m *Scenario) validateBoard() error {
	if !m.validNations() {
		return errors.New("Invalid nation")
	}
	if !validText(m.Name, 32) {
		return errors.New("Invalid scenario name")
	}
	if m.Width < 8 || m.Width > 96 || m.Height < 6 || m.Height > 64 || len(m.Cells) != m.Width*m.Height {
		return errors.New("Invalid map dimensions or cell count")
	}
	if m.Theater != "" && (m.Theater != "east" || m.VictoryTarget <= 0) {
		return errors.New("Invalid theater")
	}
	var score victoryScore
	firstObjective := -1
	for i, c := range m.Cells {
		switch c.Terrain {
		case "plain", "forest", "hill", "bridge", "town", "trench":
		case "river":
			if c.Objective || c.Road {
				return errors.New("Invalid objective")
			}
		default:
			return errors.New("Invalid terrain")
		}
		if c.Name != "" && !validText(c.Name, 20) {
			return errors.New("Invalid cell name")
		}
		if c.Owner != "" && (!c.Objective || (c.Owner != "blue" && c.Owner != "red")) {
			return errors.New("Invalid owner")
		}
		if c.Sea && c.Terrain != "river" {
			return errors.New("Invalid sea")
		}
		if c.TownLevel != 0 && (c.TownLevel < 1 || c.TownLevel > 3 || !c.Objective || c.Terrain != "town") {
			return errors.New("Invalid town level")
		}
		if c.VP < 0 || c.VP > 20 || c.VP > 0 && (!c.Objective || m.VictoryTarget == 0) {
			return errors.New("Invalid victory points")
		}
		if c.HQ != "" && (m.VictoryTarget == 0 || c.HQ != "blue" && c.HQ != "red" ||
			!c.Objective || c.Terrain != "town" || c.Owner == "") {
			return errors.New("Invalid headquarters")
		}
		if m.VictoryTarget != 0 {
			score.add(c)
		}
		if c.Objective && firstObjective < 0 {
			firstObjective = i
		}
	}
	if firstObjective < 0 {
		return errors.New("At least one objective is required")
	}
	if m.VictoryTarget != 0 && (m.VictoryTarget <= score.total/2 || m.VictoryTarget > score.total) {
		return errors.New("Invalid victory target")
	}
	if (score.blueHQ == 0) != (score.redHQ == 0) {
		return errors.New("Both sides require headquarters")
	}
	if len(m.Units) > 64 {
		return errors.New("Invalid unit count")
	}
	ids := make(map[string]bool, len(m.Units))
	occupied := make([]bool, len(m.Cells))
	// 每支部队用独立标记检查路径回环，整张地图只分配一次访问表。
	seen := make([]byte, len(m.Cells))
	for i, u := range m.Units {
		if !unitID.MatchString(u.ID) || ids[u.ID] || !validText(u.Name, 24) {
			return errors.New("Invalid unit")
		}
		ids[u.ID] = true
		if u.Side != "blue" && u.Side != "red" {
			return errors.New("Invalid unit")
		}
		if u.XP < 0 || u.XP > 100 || u.General < 0 || u.General > 3 {
			return errors.New("Invalid unit")
		}
		if u.Kind != "infantry" && u.Kind != "cavalry" && u.Kind != "artillery" {
			return errors.New("Invalid unit")
		}
		if !m.passable(u.At) || occupied[u.At] {
			return errors.New("Invalid unit position")
		}
		occupied[u.At] = true
		if u.HP < 1 || u.HP > 100 || u.Morale < 0 || u.Morale > 100 || u.Supply < 0 || u.Supply > 100 {
			return errors.New("Invalid unit")
		}
		if !m.validPath(u, seen, byte(i+1)) || !m.validWaypoints(u) {
			return errors.New("Invalid unit")
		}
	}
	// 从任意据点出发，只检查永久地形，临时驻军不应把道路判成断路。
	clear(seen)
	seen[firstObjective] = 1
	queue := make([]int, 1, len(m.Cells))
	queue[0] = firstObjective
	for head := 0; head < len(queue); head++ {
		m.neighbors(queue[head], func(i int) {
			if seen[i] == 0 && m.passable(i) {
				seen[i] = 1
				queue = append(queue, i)
			}
		})
	}
	for i, c := range m.Cells {
		if (occupied[i] || c.Objective) && seen[i] == 0 {
			return errors.New("Unreachable units or objectives")
		}
	}
	return nil
}

func (m *Scenario) validPath(u Unit, seen []byte, mark byte) bool {
	if len(u.Path) == 0 {
		return u.Progress == 0 && u.TransitCredit == 0
	}
	if len(u.Path) >= len(m.Cells) || math.IsNaN(u.Progress) || u.Progress < 0 || u.Progress > 1 {
		return false
	}
	previous := u.At
	seen[previous] = mark
	for _, at := range u.Path {
		if !m.passable(at) || seen[at] == mark || m.distance(previous, at) != 1 {
			return false
		}
		seen[at] = mark
		previous = at
	}
	return true
}

// ValidateState 只读校验完整存档。终局允许一方或双方没有幸存单位。
func ValidateState(s *State) error {
	if s == nil {
		return errors.New("Missing state")
	}
	if err := s.validateBoard(); err != nil {
		return err
	}
	if len(s.Visible) != 0 || len(s.Contacts) != 0 || len(s.Battles) != 0 {
		return errors.New("Expected full state")
	}
	if !s.validArmies() {
		return errors.New("Invalid army")
	}
	if !s.validMusters() {
		return errors.New("Invalid muster state")
	}
	if !s.validNationLosses() {
		return errors.New("Invalid nation losses")
	}
	if err := s.validateFunds(); err != nil {
		return err
	}
	for _, u := range s.Units {
		if c := s.Cells[u.At]; !u.Routed && c.Objective && c.Owner != u.Side {
			return errors.New("Objective owner conflicts with occupying unit")
		}
		if u.Disruption < 0 || u.Disruption > 100 || u.RegroupUntil < 0 ||
			u.RegroupUntil != 0 && (u.RegroupUntil <= s.Minute || u.RegroupUntil-s.Minute > 60 ||
				u.Stance != "withdraw" && (u.Stance != "" || len(u.Path) != 0)) {
			return errors.New("Invalid organization")
		}
		if u.TransitCredit != 0 && !s.validTransitCredit(&u) {
			return errors.New("Invalid transit credit")
		}
		if !s.validRout(u) {
			return errors.New("Invalid rout")
		}
		if !s.validStance(u) {
			return errors.New("Invalid unit stance")
		}
	}
	if err := s.Settlement.resolve(s.VictoryTarget).checkStored(s); err != nil {
		return err
	}
	if s.CasualtiesSince < 0 || s.CasualtiesSince > s.Minute {
		return errors.New("Invalid casualty start minute")
	}
	// 每分钟最多六十四支部队各损失一百点兵力。用除法检查上界，避免长局乘法溢出。
	elapsed := s.Minute - s.CasualtiesSince
	for _, c := range []CasualtyCount{s.Casualties.Blue, s.Casualties.Red} {
		if !c.tracked || c.Units < 0 || c.HP < c.Units || c.HP > math.MaxInt-6400 ||
			!lossesFit(c.HP, c.Units, elapsed) {
			return errors.New("Invalid casualty counts")
		}
	}
	if !s.validLossRows(s.KindLosses, s.KindLossesSince) {
		return errors.New("Invalid kind losses")
	}
	if !s.validSectorLosses() {
		return errors.New("Invalid sector losses")
	}
	if !s.validLossInterval() {
		return errors.New("Inconsistent loss interval")
	}
	if !s.validAttritionLosses() {
		return errors.New("Invalid attrition losses")
	}
	if len(s.Events) > 4*eventLimit {
		return errors.New("Too many events")
	}
	counts := map[string]int{}
	reportedSides := map[string]string{}
	last := 0
	for _, e := range s.Events {
		if e.Audience != "" && e.Audience != "blue" && e.Audience != "red" && e.Audience != "private" {
			return errors.New("Invalid event audience")
		}
		// 旧战报和未分类消息不补分类。战斗与征兵明细不能作为公共消息载入。
		switch e.Category {
		case "", eventObjective:
		case eventMarchStop:
			if e.UnitID == "" {
				return errors.New("Missing march stop unit")
			}
		case eventCombat, eventRecruit:
			if e.Audience == "" {
				return errors.New("Invalid event audience")
			}
		default:
			return errors.New("Invalid event category")
		}
		if e.UnitID != "" {
			if side := reportedSides[e.UnitID]; (side != "" && side != e.Audience) || !s.validEventUnit(e) {
				return errors.New("Invalid event unit")
			}
			reportedSides[e.UnitID] = e.Audience
		}
		counts[e.Audience]++
		if hit := e.Impact; hit != nil {
			if e.Category != eventCombat || e.From != nil || e.Calc == "" || hit.Before < 1 || hit.Before > 100 ||
				hit.After < 0 || hit.After > hit.Before || hit.Remaining < 0 || hit.Remaining > hit.Organization || hit.Organization > 100 {
				return errors.New("Invalid impact report")
			}
		}
		if e.From != nil && ((e.Audience != "blue" && e.Audience != "red") || e.At == nil || *e.From < 0 || *e.From >= len(s.Cells) || *e.From == *e.At) {
			return errors.New("Invalid fire event")
		}
		// 旧战报没有计算明细。新明细只允许在带落点的阵营私有战报中按行保存。
		if e.Calc != "" {
			if e.At == nil || (e.Audience != "blue" && e.Audience != "red") || utf8.RuneCountInString(e.Calc) > 512 {
				return errors.New("Invalid combat calculation")
			}
			for line := range strings.SplitSeq(e.Calc, "\n") {
				if !validText(line, 256) {
					return errors.New("Invalid combat calculation")
				}
			}
		}
		if counts[e.Audience] > eventLimit || e.At != nil && (*e.At < 0 || *e.At >= len(s.Cells)) {
			return errors.New("Invalid event")
		}
		if e.Minute < last || e.Minute > s.Minute || !validText(e.Text, 256) {
			return errors.New("Invalid event")
		}
		last = e.Minute
	}
	// 移除现役部队后，剩余的不同编号不能超过本方实际被歼部队数。
	for i := range s.Units {
		delete(reportedSides, s.Units[i].ID)
	}
	lost := map[string]int{}
	for _, side := range reportedSides {
		lost[side]++
		if lost[side] > s.Casualties.forSide(side).Units {
			return errors.New("Excess historical event units")
		}
	}
	for side, log := range s.Intel {
		if (side != "blue" && side != "red") || log == nil || len(log.Seen) > 64 {
			return errors.New("Invalid intelligence log")
		}
		for id, c := range log.Seen {
			if !unitID.MatchString(id) || !s.passable(c.At) || c.Minute < 0 || c.Minute > s.Minute ||
				(c.Kind != "infantry" && c.Kind != "cavalry" && c.Kind != "artillery") {
				return errors.New("Invalid intelligence contact")
			}
		}
	}
	return nil
}

// 战报引用的是交火当时的部队。不能用当前所在格判断归属，双方同时阵亡后仍要能读档。
// 停军与战斗共用归属校验，停军不提供开火格和伤害计算。
func (s *State) validEventUnit(e Event) bool {
	if e.At == nil {
		return false
	}
	if e.Category == eventMarchStop {
		if e.From != nil || e.Calc != "" || !s.passable(*e.At) {
			return false
		}
	} else if e.Category != eventCombat {
		return false
	}
	if (e.Audience != "blue" && e.Audience != "red") || !unitID.MatchString(e.UnitID) {
		return false
	}
	for i := range s.Units {
		if s.Units[i].ID == e.UnitID {
			return s.Units[i].Side == e.Audience
		}
	}
	// 已阵亡的编号不在现役表中，但不能指向本方情报中的敌军。
	if log := s.Intel[e.Audience]; log != nil {
		if _, enemy := log.Seen[e.UnitID]; enemy {
			return false
		}
	}
	return s.Casualties.forSide(e.Audience).Units > 0
}

// 将领的任职对象是集团军或独立部队。同军成员同步的编号只计一次。
func (s *State) validArmies() bool {
	type slot struct {
		side string
		id   int
	}
	slots := make(map[slot]bool)
	generals := make(map[slot]bool)
	claim := func(side string, general int) bool {
		if general == 0 {
			return true
		}
		key := slot{side, general}
		if general < 1 || general > 3 || generals[key] {
			return false
		}
		generals[key] = true
		return true
	}
	members := make(map[string]*Army)
	for i := range s.Armies {
		a := &s.Armies[i]
		key := slot{a.Side, a.ID}
		if (a.Side != "blue" && a.Side != "red") || a.ID < 1 || a.ID > 8 || slots[key] || a.Sector < 0 || a.Sector > 3 ||
			!claim(a.Side, a.General) || len(a.Members) == 0 || len(a.Members) > len(s.Units) {
			return false
		}
		slots[key] = true
		for _, id := range a.Members {
			if members[id] != nil {
				return false
			}
			members[id] = a
		}
		if a.Progress != nil || !s.validStoredPlan(a) {
			return false
		}
		manual := make(map[string]bool)
		for _, id := range a.Manual {
			if members[id] != a || manual[id] {
				return false
			}
			manual[id] = true
		}
		for id, at := range a.Targets {
			if members[id] != a || manual[id] || !s.passable(at) {
				return false
			}
		}
	}
	// 逐一核销成员，剩余编号指向不存在或已阵亡的部队。
	for _, u := range s.Units {
		if a := members[u.ID]; a != nil {
			if _, assigned := a.Targets[u.ID]; u.Routed && assigned {
				return false
			}
			if u.Side != a.Side || u.General != a.General {
				return false
			}
			delete(members, u.ID)
		} else if !claim(u.Side, u.General) {
			return false
		}
	}
	return len(members) == 0
}

// 读档和下令共用图线规则，进攻时允许保留原防线。
func (s *State) validStoredPlan(a *Army) bool {
	if a.FireAt != nil && (s.Winner != "" || !s.canFocus(a, *a.FireAt, s.Vision(a.Side))) {
		return false
	}
	if a.Doctrine != "" && a.Doctrine != "assault" && a.Doctrine != "careful" {
		return false
	}
	if len(a.Queue) > 3 || a.Mode == "idle" && len(a.Queue) > 0 {
		return false
	}
	for _, stage := range a.Queue {
		if stage.Mode != "attack" && stage.Mode != "defend" || !s.validStoredLine(stage.Line) {
			return false
		}
	}
	if a.Paused && len(a.Targets) != 0 {
		return false
	}
	switch a.Mode {
	case "idle":
		return len(a.Front) == 0 && len(a.Offensive) == 0 && !a.Paused && len(a.Targets) == 0 && len(a.Manual) == 0
	case "defend":
		return len(a.Offensive) == 0 && s.validStoredLine(a.Front)
	case "attack":
		return (len(a.Front) == 0 || s.validStoredLine(a.Front)) && s.validStoredLine(a.Offensive)
	default:
		return false
	}
}

// 图线可以跨河，至少一格能通行。逐格检查边界后再计算相邻距离。
func (s *State) validStoredLine(line []int) bool {
	if len(line) == 0 || len(line) > 96 {
		return false
	}
	seen := make(map[int]bool, len(line))
	passable := false
	for i, at := range line {
		if at < 0 || at >= len(s.Cells) || seen[at] || i > 0 && s.distance(line[i-1], at) != 1 {
			return false
		}
		seen[at] = true
		passable = passable || s.passable(at)
	}
	return passable
}

func (s *State) validStance(u Unit) bool {
	// 开关可随行军和手动炮击保留，自动瞄准仅在自动炮击准备期间成立。
	if (u.AutoBarrage && u.Kind != "artillery") || (u.AutoAim && (!u.AutoBarrage || u.Stance != "barrage")) {
		return false
	}
	if u.ReadyAt < 0 || u.ReadyAt-s.Minute > 90 || u.Until < 0 || u.Stance != "withdraw" && u.Stance != "" && len(u.Path) != 0 {
		return false
	}
	left := u.Until - s.Minute
	switch u.Stance {
	case "":
		return u.Until == 0 && (u.Aim == 0 || u.Aim == -1)
	case "dig":
		return u.Kind == "infantry" && u.Until >= 30 && left <= 30 && u.Aim == 0
	case "scout":
		return u.Kind == "cavalry" && left > 0 && left <= 45 && u.ReadyAt-u.Until == 45 && u.Aim == 0
	case "barrage":
		// 旧档仍按原定时刻冷却，校射结束到可用时刻只允许新旧两种间隔。
		gap := u.ReadyAt - u.Until
		if u.Kind != "artillery" || left <= 0 || left > barrageDelay ||
			(gap != barrageCooldown-barrageDelay && gap != 60-barrageDelay) || u.Aim < 0 || u.Aim >= len(s.Cells) {
			return false
		}
		// 自动选点时必须有驻军，故不可能是河面。准备期间目标可能已经离开视野。
		if u.AutoAim && !s.passable(u.Aim) {
			return false
		}
		d := s.distance(u.At, u.Aim)
		return d >= 2 && d <= 4
	case "withdraw":
		if len(u.Path) != 1 || u.Path[0] != u.Aim {
			return false
		}
		duration := s.travel(u.Kind, u.At, u.Aim)
		return left > 0 && left <= duration && u.Progress == float64(duration-left)/float64(duration)
	default:
		return false
	}
}
