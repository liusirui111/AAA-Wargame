package engine

import (
	"errors"
	"slices"
)

// 分散行军只公开落点。原令与新路线都留在服务端，供确认时核对。
type GroupMarchPreview struct {
	plan   WaypointPreview
	routes [][]int
}

func (p *GroupMarchPreview) Stops() []WaypointStop { return p.plan.Stops() }

// 正式寻路允许借道友军。按己方视野划分连通区域，避免为每个候选格反复寻路。
func (s *State) marchRegions(side string, known []int) []int {
	regions := make([]int, len(known))
	queue := make([]int, 0, len(known))
	for i, n := range known {
		if !s.passable(i) || n != 0 && s.Units[n-1].Side != side {
			regions[i] = -1
		}
	}
	for i, v := range regions {
		if v != 0 {
			continue
		}
		regions[i] = i + 1
		queue = append(queue[:0], i)
		for j := 0; j < len(queue); j++ {
			s.neighbors(queue[j], func(at int) {
				if regions[at] == 0 {
					regions[at] = i + 1
					queue = append(queue, at)
				}
			})
		}
	}
	return regions
}

func (s *State) PreviewGroupMarch(side string, ids []string, target int) (*GroupMarchPreview, error) {
	if s.Winner != "" {
		return nil, errors.New("Game over")
	}
	if side != "blue" && side != "red" || len(ids) < 2 || len(ids) > 64 || !s.passable(target) {
		return nil, errors.New("Invalid batch")
	}
	ids = slices.Clone(ids)
	slices.Sort(ids)
	units := make([]*Unit, len(ids))
	for i, id := range ids {
		if i > 0 && ids[i-1] == id {
			return nil, errors.New("Invalid batch")
		}
		u, err := s.commanded(side, id)
		if err != nil || s.unitArmy(u) != nil || u.RegroupUntil > s.Minute || u.Stance != "" || u.Fighting {
			return nil, errors.New("Unit unavailable")
		}
		units[i] = u
	}
	known := s.KnownOccupancy(side)
	regions := s.marchRegions(side, known)
	// 未选友军已有目的地与续站不能抢占。本批原令会同时撤销。
	for i := range s.Units {
		u := &s.Units[i]
		if u.Side != side || slices.Contains(ids, u.ID) {
			continue
		}
		if n := len(u.Path); n > 0 {
			known[u.Path[n-1]] = i + 1
		}
		for _, at := range u.Waypoints {
			known[at] = i + 1
		}
	}
	var slots []int
	for at, n := range known {
		if n == 0 && regions[at] > 0 && s.distance(target, at) <= 5 {
			slots = append(slots, at)
		}
	}
	p := &GroupMarchPreview{plan: WaypointPreview{side: side, target: target, ids: ids}}
	for _, u := range units {
		best := -1
		for j, at := range slots {
			if regions[at] != regions[u.At] {
				continue
			}
			if best < 0 {
				best = j
				continue
			}
			old := slots[best]
			dr := s.distance(target, at) - s.distance(target, old)
			if dr < 0 || dr == 0 && s.distance(u.At, at) < s.distance(u.At, old) {
				best = j
			}
		}
		if best < 0 {
			return nil, errors.New("Insufficient destinations")
		}
		at := slots[best]
		slots = slices.Delete(slots, best, best+1)
		_, path, err := s.orderPath(side, u.ID, at)
		if err != nil {
			return nil, errors.New("Insufficient destinations")
		}
		p.plan.stops = append(p.plan.stops, WaypointStop{UnitID: u.ID, At: at})
		p.plan.base = append(p.plan.base, marchSnapshot{from: u.At, path: slices.Clone(u.Path), queue: slices.Clone(u.Waypoints)})
		p.routes = append(p.routes, path)
	}
	return p, nil
}

// 房间锁内允许格内自然推进。重算整批落点和正式路径，全部一致才一次性改令。
func (s *State) CommitGroupMarch(side string, p *GroupMarchPreview) error {
	changed := errors.New("Preview changed")
	if p == nil || p.plan.side != side {
		return changed
	}
	now, err := s.PreviewGroupMarch(side, p.plan.ids, p.plan.target)
	if err != nil || !slices.Equal(now.plan.stops, p.plan.stops) {
		return changed
	}
	for i, old := range p.plan.base {
		cur := now.plan.base[i]
		if old.from != cur.from || !slices.Equal(old.path, cur.path) || !slices.Equal(old.queue, cur.queue) || !slices.Equal(p.routes[i], now.routes[i]) {
			return changed
		}
	}
	for i, id := range p.plan.ids {
		u, _ := s.commanded(side, id)
		u.Waypoints = nil
		s.redirect(u, now.routes[i])
	}
	s.refreshObservation()
	return nil
}
