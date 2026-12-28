package engine

import "errors"

const maxWaypoints = 6

// 每段都是普通命令。只预订目的地，走到前一站才根据当时可见的占位寻路。
func (s *State) waypoint(u *Unit, action string, target int) error {
	n := len(u.Waypoints)
	if action == "undo-waypoint" {
		if n == 0 || target != -1 {
			return errors.New("No queued waypoint")
		}
		u.Waypoints = u.Waypoints[:n-1]
		if n == 1 {
			u.Waypoints = nil
		}
		return nil
	}
	if !s.passable(target) || u.Stance == "withdraw" {
		return errors.New("Invalid target")
	}
	if len(u.Path) == 0 {
		if target == u.At {
			return errors.New("Invalid target")
		}
		return s.Order(u.Side, u.ID, target)
	}
	if n >= maxWaypoints {
		return errors.New("Waypoint queue full")
	}
	previous := u.Path[len(u.Path)-1]
	if n > 0 {
		previous = u.Waypoints[n-1]
	}
	if target == previous {
		return errors.New("Repeated destination")
	}
	s.takeManualControl(u)
	u.Waypoints = append(u.Waypoints, target)
	s.refreshObservation()
	return nil
}

func (s *State) nextWaypoint(u *Unit) {
	at := u.Waypoints[0]
	u.Waypoints = u.Waypoints[1:]
	occupied := s.KnownOccupancy(u.Side)
	if n := occupied[at]; n == 0 || s.Units[n-1].Side != u.Side {
		if path := s.route(u, at, occupied); len(path) > 0 {
			u.follow(path)
			if len(u.Waypoints) == 0 {
				u.Waypoints = nil
			}
			return
		}
	}
	u.setPath(nil)
	s.reportAt(u.Side, u.At, "%s下一站受阻，已停止行军。", u.Name)
}

func (m *Scenario) validWaypoints(u Unit) bool {
	if len(u.Waypoints) == 0 {
		return true
	}
	if len(u.Waypoints) > maxWaypoints || len(u.Path) == 0 || u.Stance != "" || u.RegroupUntil != 0 {
		return false
	}
	previous := u.Path[len(u.Path)-1]
	for _, at := range u.Waypoints {
		if at == previous || !m.passable(at) {
			return false
		}
		previous = at
	}
	return true
}
