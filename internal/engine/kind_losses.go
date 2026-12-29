package engine

// 与分区账共用按值复制的三栏结构，兵种顺序固定为步兵、骑兵、炮兵。
type KindLosses = SectorLosses

func lossKind(kind string) int {
	switch kind {
	case "infantry":
		return 0
	case "cavalry":
		return 1
	case "artillery":
		return 2
	}
	panic("Invalid unit kind")
}

// 未经读档的旧权威状态也从当前分钟起算，阵营快照缺失的统计始终保持缺失。
func (s *State) kindTotals() (KindLosses, int) {
	if len(s.Visible) == 0 && s.KindLosses == (KindLosses{}) {
		return newSectorLosses(), s.Minute
	}
	return s.KindLosses, s.KindLossesSince
}

// 两本分账先分别通过总账校验，每行合计均不超过总账，逐项相减不会溢出。
// 较早起算的分账多出的损失只能发生在两个起点之间；同分钟起算时差额必须为零。
func (s *State) validLossInterval() bool {
	early, late := &s.SectorLosses, &s.KindLosses
	start, end := s.SectorLossesSince, s.KindLossesSince
	if start > end {
		early, late = late, early
		start, end = end, start
	}
	for _, side := range []string{"blue", "red"} {
		first, last := early.forSide(side), late.forSide(side)
		hp, units := 0, 0
		for i := range first {
			hp += first[i].HP - last[i].HP
			units += first[i].Units - last[i].Units
		}
		if units < 0 || hp < units || !lossesFit(hp, units, end-start) {
			return false
		}
	}
	return true
}
