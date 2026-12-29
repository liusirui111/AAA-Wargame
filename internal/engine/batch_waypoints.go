package engine

import (
	"errors"
	"slices"
)

// 预览对客户端只公开每支部队对应的格号。原路线只供服务端核对。
type WaypointStop struct {
	UnitID string `json:"unitId"`
	At     int    `json:"at"`
}

type marchSnapshot struct {
	from        int
	path, queue []int
}

type WaypointPreview struct {
	side   string
	target int
	ids    []string
	base   []marchSnapshot
	stops  []WaypointStop
}

func (p *WaypointPreview) Stops() []WaypointStop {
	return slices.Clone(p.stops)
}

// 本批只续站，不接管集团军成员、不启动静止部队、不取消已有战术。
func (s *State) waypointMembers(side string, ids []string) ([]*Unit, error) {
	if s.Winner != "" {
		return nil, errors.New("Game over")
	}
	if side != "blue" && side != "red" || len(ids) < 2 || len(ids) > 64 {
		return nil, errors.New("Invalid batch")
	}
	units := make([]*Unit, len(ids))
	for i, id := range ids {
		if i > 0 && ids[i-1] == id {
			return nil, errors.New("Invalid batch")
		}
		u, err := s.commanded(side, id)
		if err != nil || s.unitArmy(u) != nil || u.RegroupUntil > s.Minute || u.Stance != "" || u.Fighting || len(u.Path) == 0 {
			return nil, errors.New("Unit unavailable")
		}
		if len(u.Waypoints) >= maxWaypoints {
			return nil, errors.New("Waypoint queue full")
		}
		units[i] = u
	}
	return units, nil
}

// 只避开己方预订的站点和当前已知占位。先按圈数，再按距原末站格距，最后按格号择位。
func (s *State) waypointStops(side string, target int, units []*Unit) ([]WaypointStop, error) {
	known := s.KnownOccupancy(side)
	for i := range s.Units {
		u := &s.Units[i]
		if u.Side != side {
			continue
		}
		if n := len(u.Path); n > 0 {
			known[u.Path[n-1]] = i + 1
		}
		for _, at := range u.Waypoints {
			known[at] = i + 1
		}
	}
	const radius = 5
	var slots []int
	for at, n := range known {
		if n == 0 && s.passable(at) && s.distance(target, at) <= radius {
			slots = append(slots, at)
		}
	}
	if len(slots) < len(units) {
		return nil, errors.New("Insufficient destinations")
	}
	stops := make([]WaypointStop, len(units))
	for i, u := range units {
		origin := u.Path[len(u.Path)-1]
		if n := len(u.Waypoints); n > 0 {
			origin = u.Waypoints[n-1]
		}
		best := 0
		for j, at := range slots {
			old := slots[best]
			dr := s.distance(target, at) - s.distance(target, old)
			if dr < 0 || dr == 0 && s.distance(origin, at) < s.distance(origin, old) {
				best = j
			}
		}
		stops[i] = WaypointStop{UnitID: u.ID, At: slots[best]}
		slots = slices.Delete(slots, best, best+1)
	}
	return stops, nil
}

// PreviewWaypoints 不修改战局。部队按编号排序，不依赖框选顺序。
func (s *State) PreviewWaypoints(side string, ids []string, target int) (*WaypointPreview, error) {
	if !s.passable(target) || len(ids) > 64 {
		return nil, errors.New("Invalid batch")
	}
	ids = slices.Clone(ids)
	slices.Sort(ids)
	units, err := s.waypointMembers(side, ids)
	if err != nil {
		return nil, err
	}
	stops, err := s.waypointStops(side, target, units)
	if err != nil {
		return nil, err
	}
	p := &WaypointPreview{side: side, target: target, ids: ids, stops: stops, base: make([]marchSnapshot, len(units))}
	for i, u := range units {
		p.base[i] = marchSnapshot{from: u.At, path: slices.Clone(u.Path), queue: slices.Clone(u.Waypoints)}
	}
	return p, nil
}

// CommitWaypoints 在同一房间锁内复核全部成员和落点。允许格内进度自然增长，不允许换线或跨站。
func (s *State) CommitWaypoints(side string, p *WaypointPreview) error {
	changed := errors.New("Preview changed")
	if p == nil || p.side != side || !s.passable(p.target) {
		return changed
	}
	units, err := s.waypointMembers(side, p.ids)
	if err != nil {
		return changed
	}
	for i, u := range units {
		old := p.base[i]
		if u.At != old.from || !slices.Equal(u.Path, old.path) || !slices.Equal(u.Waypoints, old.queue) {
			return changed
		}
	}
	stops, err := s.waypointStops(side, p.target, units)
	if err != nil || !slices.Equal(stops, p.stops) {
		return changed
	}
	// 只追加末站。与单兵续站相同，抵达前一站才按当时视野寻路。
	for i, u := range units {
		u.Waypoints = append(u.Waypoints, stops[i].At)
	}
	return nil
}
