package engine

import (
	"reflect"
	"testing"
)

func TestOrganizeSectors(t *testing.T) {
	m := commandField()
	m.Units[0].At = m.Width
	m.Units[len(m.Units)-1].At = 2*m.Width - 1
	extra := m.Units[0]
	extra.ID, extra.Name, extra.At = "middle", "中央团", m.Width+m.Width/2
	m.Units = append(m.Units, extra)
	s := New(m)
	sendArmyOrder(t, s, "red", ArmyOrder{Action: "organize"})
	units := append([]Unit(nil), s.Units...)
	sendArmyOrder(t, s, "blue", ArmyOrder{Action: "organize"})
	if !reflect.DeepEqual(units, s.Units) {
		t.Fatal("Sector grouping changed unit orders")
	}
	for i, id := range []string{"b", "middle", "reserve"} {
		a := s.armySlot("blue", i+1)
		if a == nil || !reflect.DeepEqual(a.Members, []string{id}) || a.Mode != "idle" {
			t.Fatalf("Unexpected composition in sector %d: %+v", i+1, a)
		}
	}
	rejectArmyMutation(t, s, "Already organized", func() error { return s.CommandArmy("blue", ArmyOrder{Action: "organize"}) })
	s = New(commandField())
	rejectArmyMutation(t, s, "Invalid army order", func() error { return s.CommandArmy("blue", ArmyOrder{Action: "organize", ArmyID: 1}) })
	if err := s.Tactic("blue", "b", "appoint", 1); err != nil {
		t.Fatal(err)
	}
	rejectArmyMutation(t, s, "Already organized", func() error { return s.CommandArmy("blue", ArmyOrder{Action: "organize"}) })
}
