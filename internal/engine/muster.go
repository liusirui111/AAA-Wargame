package engine

import (
	"crypto/rand"
	"errors"
	"fmt"
	"math"
	"slices"
	"strconv"
	"strings"
)

const (
	musterDuration = 45
	musterCooldown = 180
	musterLimit    = 2
	musterArmyCap  = 32
)

// 旧图没有显式等级，按中枢和胜利点推定。只有城镇据点能开设训练。
func (c Cell) recruitmentLevel() int {
	switch {
	case c.Terrain != "town" || !c.Objective:
		return 0
	case c.TownLevel != 0:
		return c.TownLevel
	case c.HQ != "" || c.VP >= 4:
		return 3
	case c.VP == 3:
		return 2
	default:
		return 1
	}
}

type musterSpec struct {
	kind, name     string
	level, minutes int
}

// 空兵种沿用旧档的步兵含义。开训、读档和部署共用同一份训练规则。
func trainingFor(kind string) (musterSpec, bool) {
	switch kind {
	case "", "infantry":
		return musterSpec{"infantry", "步兵", 1, musterDuration}, true
	case "cavalry":
		return musterSpec{"cavalry", "骑兵", 2, 60}, true
	case "artillery":
		return musterSpec{"artillery", "炮兵", 3, 90}, true
	default:
		return musterSpec{}, false
	}
}

func (s *State) ownsMusterTown(side string, at int) bool {
	if (side != "blue" && side != "red") || at < 0 || at >= len(s.Cells) {
		return false
	}
	c := s.Cells[at]
	return c.Terrain == "town" && c.Objective && c.Owner == side
}

func (s *State) musterStrength(side string) int {
	count := 0
	for i := range s.Units {
		if s.Units[i].Side == side {
			count++
		}
	}
	return count
}

// Recruit 只用公开的城镇归属和本方兵力决定是否受理，训练中的队伍预占本方名额。
func (s *State) Recruit(side string, at int) error {
	return s.recruit(side, at, "")
}

func (s *State) recruit(side string, at int, kind string) error {
	if s.Winner != "" || s.Minute > math.MaxInt-musterCooldown {
		return errors.New("Game over")
	}
	if at < 0 || at >= len(s.Cells) {
		return errors.New("Invalid target")
	}
	if !s.ownsMusterTown(side, at) {
		return errors.New("Not your town")
	}
	spec, ok := trainingFor(kind)
	if !ok {
		return errors.New("Wrong unit kind")
	}
	if s.Cells[at].recruitmentLevel() < spec.level {
		return errors.New("Town level too low")
	}
	strength := s.musterStrength(side)
	if strength == 0 {
		return errors.New("Game over")
	}
	training := 0
	for _, m := range s.Musters {
		if m.Side != side {
			continue
		}
		if m.At == at {
			if m.Until == 0 {
				return errors.New("Town on cooldown")
			}
			return errors.New("Town already recruiting")
		}
		if m.Until != 0 {
			training++
		}
	}
	if training >= musterLimit {
		return errors.New("Recruitment limit reached")
	}
	if strength+training >= musterArmyCap {
		return errors.New("Unit limit reached")
	}
	s.Musters = append(s.Musters, Muster{
		Nation: s.Cells[at].Nation, Side: side, At: at, Kind: kind, Until: s.Minute + spec.minutes, ReadyAt: s.Minute + musterCooldown,
	})
	s.reportCategoryAt(side, at, eventRecruit, "城镇开始征兵，预计%d分钟后完成%s训练。", spec.minutes, spec.name)
	return nil
}

// 先部署在城内，再按六角格邻接顺序寻找空位。增援不能代替行军占领其他据点。
func (s *State) musterPosition(m Muster) int {
	if len(s.Units) >= 64 || s.musterStrength(m.Side) >= musterArmyCap {
		return -1
	}
	occupied := s.occupancy()
	if occupied[m.At] == 0 {
		return m.At
	}
	position := -1
	s.neighbors(m.At, func(at int) {
		c := s.Cells[at]
		if position == -1 && s.passable(at) && occupied[at] == 0 && (!c.Objective || c.Owner == m.Side) {
			position = at
		}
	})
	return position
}

// 地图用编号末尾的数字绘制军标。只看本方现役番号，避免敌方部署影响本方编号。
func (s *State) musterNumber(side string) int {
	var used [musterArmyCap + 1]bool
	for _, u := range s.Units {
		if u.Side != side {
			continue
		}
		prefix := strings.TrimRight(u.ID, "0123456789")
		if n, err := strconv.Atoi(u.ID[len(prefix):]); err == nil && n <= musterArmyCap {
			used[n] = true
		}
	}
	return 1 + slices.Index(used[1:], false)
}

// 同一城镇的开训时刻唯一，读档和减员都不会重置。随机段隔离自制剧本的任意编号。
func (s *State) musterID(m Muster, number int) string {
	start := strconv.FormatInt(int64(m.ReadyAt-musterCooldown), 36)
	prefix := "m" + strconv.FormatInt(int64(m.At), 36) + "_" + start + "_"
	for {
		id := prefix + rand.Text()[:26] + "_" + strconv.Itoa(number)
		if !slices.ContainsFunc(s.Units, func(u Unit) bool { return u.ID == id }) {
			return id
		}
	}
}

// 占领和伤亡先结算，已经被全歼的部队不能靠同分钟抵达的新兵翻盘。
func (s *State) resolveMusters() {
	if len(s.Musters) == 0 {
		return
	}
	if s.elimination() != "" {
		s.Musters = nil
		return
	}
	var rallies []musterRally
	kept := s.Musters[:0]
	for _, m := range s.Musters {
		if !s.ownsMusterTown(m.Side, m.At) || s.Cells[m.At].Nation != m.Nation {
			if m.Until != 0 {
				s.reportCategoryAt(m.Side, m.At, eventRecruit, "城镇失守，征兵取消。")
			}
			continue
		}
		if m.Until != 0 && s.Minute >= m.Until {
			spec, _ := trainingFor(m.Kind)
			if at := s.musterPosition(m); at >= 0 {
				number := s.musterNumber(m.Side)
				name := fmt.Sprintf("新编%s第%d旅", spec.name, number)
				s.Units = append(s.Units, Unit{
					ID: s.musterID(m, number), Name: name, Nation: m.Nation, Side: m.Side, Kind: spec.kind,
					At: at, HP: 70, Morale: 75, Supply: 80, AutoBarrage: spec.kind == "artillery",
				})
				s.reportCategoryAt(m.Side, at, eventRecruit, "%s完成训练，已部署。", name)
				if m.RallyAt != nil {
					rallies = append(rallies, musterRally{unit: len(s.Units) - 1, at: *m.RallyAt})
					m.RallyAt = nil
				}
				m.Until = 0
			} else if m.Until == s.Minute {
				s.reportCategoryAt(m.Side, m.At, eventRecruit, "%s已完成训练，等待部署。", spec.name)
			}
		}
		if m.Until != 0 || s.Minute < m.ReadyAt {
			kept = append(kept, m)
		}
	}
	s.Musters = kept
	if len(rallies) != 0 {
		s.dispatchRallies(rallies)
	}
}

// 堵塞可能持续到冷却结束之后，此时仍须保留原完训时间和训练名额。
func (s *State) validMusters() bool {
	seen := make(map[int]bool)
	training := make(map[string]int)
	for _, m := range s.Musters {
		if !s.ownsMusterTown(m.Side, m.At) || s.Cells[m.At].Nation != m.Nation || seen[m.At] || m.ReadyAt < musterCooldown {
			return false
		}
		if m.RallyAt != nil && (m.Until == 0 || !s.passable(*m.RallyAt)) {
			return false
		}
		spec, ok := trainingFor(m.Kind)
		if !ok || s.Cells[m.At].recruitmentLevel() < spec.level {
			return false
		}
		seen[m.At] = true
		start := m.ReadyAt - musterCooldown
		if start > s.Minute {
			return false
		}
		if m.Until == 0 {
			if s.Minute < start+spec.minutes || s.Minute >= m.ReadyAt {
				return false
			}
			continue
		}
		if m.Until != start+spec.minutes {
			return false
		}
		training[m.Side]++
	}
	for side, count := range training {
		strength := s.musterStrength(side)
		if count > musterLimit || strength == 0 || strength+count > musterArmyCap {
			return false
		}
	}
	return true
}
