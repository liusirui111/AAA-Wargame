package engine

import (
	"slices"
	"testing"
)

func raidBoard() Scenario {
	m := testBoard()
	m.Theater, m.VictoryTarget = "east", 15
	m.Cells[27] = aiTown("", "", 3)
	m.Cells[2], m.Cells[47] = aiTown("blue", "", 3), aiTown("red", "", 10)
	m.Units[0].At, m.Units[0].Kind, m.Units[1].At = 1, "cavalry", 3
	second := m.Units[0]
	second.ID, second.At = "reserve", 0
	m.Units = append(m.Units, second)
	return m
}

func TestRaidCommitment(t *testing.T) {
	s := New(raidBoard())
	issue(t, s, 0, 47)
	for _, enemy := range []int{3, 46, 3, 46, 3} {
		s.Units[1].At = enemy
		s.plan("blue", nil)
		if !slices.Equal(s.Units[0].Path, []int{2}) {
			t.Fatalf("Lost reserve route: %v", s.Units[0].Path)
		}
		if path := s.Units[2].Path; len(path) == 0 || path[len(path)-1] != 47 {
			t.Fatalf("Second reserve distracted: %v", path)
		}
	}
}

func TestRaidSafety(t *testing.T) {
	for _, tc := range []struct {
		name string
		edit func(*Scenario)
	}{
		{"hidden", func(m *Scenario) { m.Units[1].At = 6 }},
		{"bridge", func(m *Scenario) { m.Cells[1].Terrain = "bridge" }},
		{"slow", func(m *Scenario) { m.Units[0].Kind, m.Units[1].Kind = "infantry", "cavalry" }},
		{"low supply", func(m *Scenario) { m.Units[0].Supply = 30 }},
		{"gun", func(m *Scenario) { m.Units[1].Kind = "artillery" }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			m := raidBoard()
			tc.edit(&m)
			s := New(m)
			issue(t, s, 0, 47)
			before := slices.Clone(s.Units[0].Path)
			s.plan("blue", nil)
			if !slices.Equal(before, s.Units[0].Path) {
				t.Fatalf("Unexpected diversion: %v", s.Units[0].Path)
			}
		})
	}
}

func TestRaidBetweenTowns(t *testing.T) {
	m := raidBoard()
	m.Cells[4] = aiTown("blue", "", 3)
	m.Units[2].At = 5
	s := New(m)
	issue(t, s, 2, 4)
	s.plan("blue", nil)
	if !slices.Equal(s.Units[2].Path, []int{4}) {
		t.Fatalf("Existing relief abandoned: %v", s.Units[2].Path)
	}
	if path := s.Units[0].Path; len(path) == 0 || path[len(path)-1] != 47 {
		t.Fatalf("One raid drew a second relief column: %v", path)
	}
}

func TestRaidSharedTheaters(t *testing.T) {
	for _, name := range []string{"east", "west points", "west hold", "west large"} {
		t.Run(name, func(t *testing.T) {
			m := raidBoard()
			if name != "east" {
				m.Theater = ""
			}
			if name == "west hold" || name == "west large" {
				m.VictoryTarget = 0
				for i := range m.Cells {
					m.Cells[i].VP = 0
				}
			}
			if name == "west large" {
				m.Width, m.Height = 48, 32
				m.Cells = append(m.Cells, make([]Cell, m.Width*m.Height-len(m.Cells))...)
				for i := 48; i < len(m.Cells); i++ {
					m.Cells[i].Terrain = "plain"
				}
			}
			s := New(m)
			issue(t, s, 0, 47)
			s.plan("blue", nil)
			if !slices.Equal(s.Units[0].Path, []int{2}) {
				t.Fatalf("No local relief: %v", s.Units[0].Path)
			}
			if path := s.Units[2].Path; len(path) > 0 && s.distance(path[len(path)-1], 2) <= 1 {
				t.Fatalf("Extra relief: %v", path)
			}
		})
	}
}

func TestRaidNationalAuthority(t *testing.T) {
	m := raidBoard()
	m.Cells[2].Owner, m.Cells[2].Nation = "red", "germany"
	m.Cells[47].Owner, m.Cells[47].Nation = "blue", "russia"
	m.Units[0].Side, m.Units[0].Nation = "red", "austria"
	m.Units[1].Side, m.Units[1].Nation = "blue", "russia"
	m.Units[2].Side, m.Units[2].Nation = "red", "germany"
	for _, at := range []int{1, 2} {
		m.Units[0].At = at
		m.Units[0].Kind = "infantry"
		view := New(m).ViewFor("red")
		for _, nation := range []string{"germany", "austria"} {
			for _, o := range nationalOrders(view, "red", nation) {
				if nation == "austria" && (o.id == "reserve" || o.at == 2 && o.action == "recruit") ||
					nation == "germany" && o.id == "b" {
					t.Fatalf("Order outside national command: %s %+v", nation, o)
				}
			}
		}
	}
}
