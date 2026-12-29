package engine

import "errors"

// 同一阵营的将领只能在一支部队任职，转任时必须先检查新旧两支部队。
func (s *State) Appoint(side, id string, general int) error {
	u, err := s.commanded(side, id)
	if err != nil {
		return err
	}
	if s.unitArmy(u) != nil {
		return errors.New("Use army appointment")
	}
	if general < 0 || general > 3 {
		return errors.New("Invalid general")
	}
	if u.Fighting {
		return errors.New("Unit in combat")
	}
	if general == u.General {
		return nil
	}
	if general == 0 {
		u.General = 0
		s.reportAt(side, u.At, "%s的将领已卸任。", u.Name)
		return nil
	}
	if err := s.releaseGeneral(side, general, false); err != nil {
		return err
	}
	u.General = general
	title := [...]string{"", "进攻", "防御", "后勤"}
	s.reportAt(side, u.At, "%s将领已接管%s。", title[general], u.Name)
	return nil
}

// 集团军转任需同步释放所有旧成员。单兵不能调走交战中的将领。
func (s *State) releaseGeneral(side string, general int, armyOrder bool) error {
	for i := range s.Units {
		u := &s.Units[i]
		if u.Side == side && u.General == general && u.Fighting && (!armyOrder || s.unitArmy(u) == nil) {
			return errors.New("Unit in combat")
		}
	}
	for i := range s.Armies {
		a := &s.Armies[i]
		if a.Side == side && a.General == general {
			a.General = 0
		}
	}
	for i := range s.Units {
		u := &s.Units[i]
		if u.Side == side && u.General == general {
			u.General = 0
		}
	}
	return nil
}

func (s *State) appointArmy(a *Army, general int) error {
	if a.General == general {
		return nil
	}
	if general != 0 {
		if err := s.releaseGeneral(a.Side, general, true); err != nil {
			return err
		}
	}
	a.General = general
	for _, id := range a.Members {
		u, _ := s.commanded(a.Side, id)
		u.General = general
	}
	title := [...]string{"解除将领任命", "由进攻将领指挥", "由防御将领指挥", "由后勤将领指挥"}
	s.reportSide(a.Side, "第%d集团军%s。", a.ID, title[general])
	return nil
}

// 各项加成按百分比相乘，延迟到最后一次取整，保留新兵的原有伤害。
// 同步返回本次实际使用的防御系数，受击明细不再读取将领任职状态。
func adjustedDamage(raw int, attacker, defender *Unit) (int, int64) {
	attack, defense := int64(100), int64(100)
	if attacker.General == 1 {
		attack = 115
	}
	if defender.General == 2 {
		defense = 85
	}
	veteran := int64(100 + attacker.XP/25*5)
	scaled := int64(raw) * veteran * attack * defense
	return max(1, int(scaled/(2_000_000*100*100*100))), defense
}

// 只按本轮是否直接开火和是否受损累计，区域炮击不因命中目标获得经验。
func (u *Unit) afterFire(fired, hit bool) {
	if fired {
		cost := 3
		if u.General == 3 {
			cost -= 2
		}
		u.Supply = max(0, u.Supply-cost)
		u.XP = min(100, u.XP+5)
	}
	if hit {
		u.XP = min(100, u.XP+3)
	}
}
