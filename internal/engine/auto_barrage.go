package engine

import "slices"

const (
	barrageCost     = 25
	barrageDelay    = 8
	barrageCooldown = 60
)

func (u *Unit) setAutoBarrage(enabled bool) {
	u.AutoBarrage = enabled
	if !enabled && u.AutoAim {
		u.endStance()
	}
}

// 每分钟行军前选定目标。火炮自身没有射击目标时，优先执行既有行军路线。
func (s *State) prepareAutoBarrages(targets []int) bool {
	started := false
	vision := make(map[string][]bool, 2)
	for i := range s.Units {
		u := &s.Units[i]
		if !u.AutoBarrage || u.Kind != "artillery" || u.Stance != "" || u.ReadyAt > s.Minute || u.RegroupUntil > s.Minute ||
			u.Supply < barrageCost || len(u.Path) > 0 && targets[i] < 0 {
			continue
		}
		// 接敌仅暂停手动路线。只有执行中的集团军计划能在炮击后重新分配路线。
		if len(u.Path) > 0 {
			a := s.unitArmy(u)
			if a == nil || a.Paused || a.Mode == "idle" || slices.Contains(a.Manual, u.ID) {
				continue
			}
		}
		if vision[u.Side] == nil {
			vision[u.Side] = s.Vision(u.Side)
		}
		at := s.autoBarrageTarget(u, vision[u.Side])
		if at < 0 {
			continue
		}
		u.setPath(nil)
		u.Stance, u.Aim, u.AutoAim = "barrage", at, true
		u.Supply -= barrageCost
		u.Until, u.ReadyAt = s.Minute+barrageDelay, s.Minute+barrageCooldown
		s.reportAt(u.Side, at, "%s准备自动区域炮击。", u.Name)
		started = true
	}
	return started
}

// 只统计目视敌军，优先覆盖更多目标，同等情况下优先近处、格号较小的目标。
func (s *State) autoBarrageTarget(gun *Unit, visible []bool) int {
	best, count, distance := -1, 0, 0
	for i := range s.Units {
		v := &s.Units[i]
		if v.Side == gun.Side || !visible[v.At] {
			continue
		}
		d := s.distance(gun.At, v.At)
		if d < 2 || d > 4 {
			continue
		}
		n := s.barrageCoverage(gun.Side, v.At, visible)
		if n > count || n > 0 && n == count && (d < distance || d == distance && v.At < best) {
			best, count, distance = v.At, n, d
		}
	}
	return best
}

// 友军处于杀伤圈内或已有同阵营炮击覆盖中心格时，排除该目标。
func (s *State) barrageCoverage(side string, at int, visible []bool) int {
	count := 0
	for i := range s.Units {
		u := &s.Units[i]
		if u.Side == side {
			if s.distance(at, u.At) <= 1 || u.Stance == "barrage" && u.Aim == at {
				return 0
			}
		} else if visible[u.At] && s.distance(at, u.At) <= 1 {
			count++
		}
	}
	return count
}

// 按本分钟移动和侦察结束后的实际视野复查，中心格必须仍有可见敌人。
func (s *State) safeBarrageImpact(gun *Unit) bool {
	if !s.Vision(gun.Side)[gun.Aim] {
		return false
	}
	occupied := false
	for i := range s.Units {
		u := &s.Units[i]
		if u.Side == gun.Side && s.distance(gun.Aim, u.At) <= 1 {
			return false
		}
		if u.At == gun.Aim {
			occupied = true
		}
	}
	return occupied
}
