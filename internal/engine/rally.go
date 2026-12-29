package engine

import "errors"

// SetRally 按城镇和完训时刻锁定本批新兵，空指针表示取消。预设只校验公开地形。
func (s *State) SetRally(side string, town, trainingUntil int, rallyAt *int) error {
	if s.Winner != "" {
		return errors.New("Game over")
	}
	if town < 0 || town >= len(s.Cells) {
		return errors.New("Invalid target")
	}
	if !s.ownsMusterTown(side, town) {
		return errors.New("Not your town")
	}
	if trainingUntil <= 0 {
		return errors.New("Training changed")
	}
	for i := range s.Musters {
		m := &s.Musters[i]
		if m.At != town || m.Side != side || m.Until != trainingUntil {
			continue
		}
		if rallyAt == nil {
			if m.RallyAt != nil {
				m.RallyAt = nil
				s.reportCategoryAt(side, town, eventRecruit, "本批新兵已取消集结。")
			}
			return nil
		}
		at := *rallyAt
		if !s.passable(at) {
			return errors.New("Invalid rally point")
		}
		if m.RallyAt == nil || *m.RallyAt != at {
			m.RallyAt = &at
			s.reportCategoryAt(side, at, eventRecruit, "本批新兵部署后将在此集结。")
		}
		return nil
	}
	return errors.New("Training changed")
}

type musterRally struct {
	unit int
	at   int
}

// 同分钟全部落位后再按各自阵营的已知占位寻路。只写新兵路线，不刷新接敌、情报或军令。
func (s *State) dispatchRallies(rallies []musterRally) {
	known := make(map[string][]int, 2)
	for _, rally := range rallies {
		u := &s.Units[rally.unit]
		if u.At == rally.at {
			s.reportCategoryAt(u.Side, u.At, eventRecruit, "%s已在集结点。", u.Name)
			continue
		}
		if known[u.Side] == nil {
			known[u.Side] = s.KnownOccupancy(u.Side)
		}
		occupied := known[u.Side]
		if occupied[rally.at] != 0 {
			s.reportCategoryAt(u.Side, u.At, eventRecruit, "%s集结点已被占用，原地待命。", u.Name)
			continue
		}
		path := s.route(u, rally.at, occupied)
		if len(path) == 0 {
			s.reportCategoryAt(u.Side, u.At, eventRecruit, "%s暂无通往集结点的路线，原地待命。", u.Name)
			continue
		}
		u.setPath(path)
		s.reportCategoryAt(u.Side, rally.at, eventRecruit, "%s已向集结点开进。", u.Name)
	}
}
