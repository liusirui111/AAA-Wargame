package engine

// 战区按地理位置划分，与集团军归属无关。定长数组按值复制，未公开一侧整行省略。
type SectorLosses struct {
	Blue [3]CasualtyCount `json:"blue,omitzero"`
	Red  [3]CasualtyCount `json:"red,omitzero"`
}

func newSectorLosses() SectorLosses {
	var losses SectorLosses
	for i := range losses.Blue {
		losses.Blue[i].tracked = true
		losses.Red[i].tracked = true
	}
	return losses
}

// 首次投影旧状态与读档一致，已经裁剪的快照不能补齐缺失阵营。
func (s *State) sectorTotals() (SectorLosses, int) {
	if len(s.Visible) == 0 && s.SectorLosses == (SectorLosses{}) {
		return newSectorLosses(), s.Minute
	}
	return s.SectorLosses, s.SectorLossesSince
}

func (l *SectorLosses) forSide(side string) *[3]CasualtyCount {
	if side == "blue" {
		return &l.Blue
	}
	return &l.Red
}

// 与地图战区顺序一致，东线按行由北至南，其余剧本按列由西至东。
func (s *State) lossSector(at int) int {
	if s.Theater == "east" {
		return (at / s.Width) * 3 / s.Height
	}
	return (at % s.Width) * 3 / s.Width
}

func (c *CasualtyCount) addLoss(hp int, destroyed bool) {
	c.HP += hp
	if destroyed {
		c.Units++
	}
}

// 先从总账扣除每区数值，逐项校验以免伪造大数造成加法溢出。
// 同时起算必须恰好扣完。旧档差额只能属于开始分区计数前的时段。
func (s *State) validSectorLosses() bool { return s.validLossRows(s.SectorLosses, s.SectorLossesSince) }
func (s *State) validLossRows(rows SectorLosses, since int) bool {
	if since < s.CasualtiesSince || since > s.Minute {
		return false
	}
	for _, side := range []string{"blue", "red"} {
		total := *s.Casualties.forSide(side)
		hp, units := total.HP, total.Units
		for _, part := range rows.forSide(side) {
			if !part.tracked || part.Units < 0 || part.HP < part.Units || part.HP > hp || part.Units > units {
				return false
			}
			hp -= part.HP
			units -= part.Units
		}
		if hp < units || !lossesFit(hp, units, since-s.CasualtiesSince) ||
			!lossesFit(total.HP-hp, total.Units-units, s.Minute-since) {
			return false
		}
	}
	return true
}

func lossesFit(hp, units, minutes int) bool {
	return (hp == 0 || (hp-1)/6400 < minutes) && (units == 0 || (units-1)/64 < minutes)
}
