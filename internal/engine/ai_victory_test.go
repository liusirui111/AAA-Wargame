package engine

import (
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"slices"
	"testing"
	"time"
)

func aiTown(side, hq string, vp int) Cell {
	return Cell{Terrain: "town", Objective: true, Owner: side, HQ: hq, VP: vp}
}

func TestAIVictoryDecisions(t *testing.T) {
	for _, side := range []string{"blue", "red"} {
		enemy := opposingSide(side)
		for _, tc := range []struct {
			name string
			edit func(*Scenario)
			want int
		}{
			{"value", func(m *Scenario) {
				m.Cells[1], m.Cells[5] = aiTown(enemy, "", 0), aiTown(enemy, "", 8)
			}, 5},
			{"win by points", func(m *Scenario) {
				m.Cells[8] = aiTown(side, "", 10)
				m.Cells[1], m.Cells[5] = aiTown(enemy, "", 2), aiTown(enemy, "", 7)
				m.VictoryTarget = 12
			}, 1},
			{"deny enemy victory", func(m *Scenario) {
				// 丢掉己方五分城之前，必须先夺下至少三分；近处两个两分城都不足以解围。
				m.Cells[1], m.Cells[2], m.Cells[6] = aiTown(enemy, "", 2), aiTown(enemy, "", 2), aiTown(enemy, "", 3)
				m.VictoryTarget = 10
			}, 6},
			{"last enemy headquarters", func(m *Scenario) {
				m.Cells[8] = aiTown(side, side, 5)
				m.Cells[1], m.Cells[5] = aiTown(enemy, "", 7), aiTown(enemy, enemy, 1)
			}, 5},
			{"recover headquarters", func(m *Scenario) {
				m.Cells[8] = aiTown(side, side, 5)
				m.Cells[1], m.Cells[5] = aiTown(enemy, "", 7), aiTown(enemy, side, 1)
				m.Cells[15] = aiTown(enemy, enemy, 1)
				m.Cells[23] = aiTown(enemy, enemy, 1)
			}, 5},
			{"last defense", func(m *Scenario) {
				m.Cells[0], m.Cells[1] = aiTown(side, side, 5), aiTown(enemy, enemy, 6)
				m.Units[1].At = 2
				m.VictoryTarget = 10
			}, -1},
		} {
			t.Run(side+"/"+tc.name, func(t *testing.T) {
				m := testBoard()
				m.Cells[27].Objective = false
				m.Units[0].Side, m.Units[1].Side = side, enemy
				m.Cells[8] = aiTown(side, "", 5)
				m.VictoryTarget = 13
				tc.edit(&m)
				s := New(m)
				s.plan(side, nil)
				u := s.Units[0]
				if tc.want == -1 {
					if len(u.Path) != 0 || u.Stance != "dig" {
						t.Fatalf("Exposed a threatened headquarters: %+v", u)
					}
				} else if len(u.Path) == 0 || u.Path[len(u.Path)-1] != tc.want {
					t.Fatalf("Expected target %d, got route %v", tc.want, u.Path)
				}
			})
		}
	}
}

// 对称部署，每方三个中枢、三个前沿城市。守军静止时需要夺取两座以上前沿城市。
func aiVictoryField() Scenario {
	const w, h = 96, 64
	m := Scenario{Name: "东部演习", Theater: "east", Width: w, Height: h, VictoryTarget: 70, Cells: make([]Cell, w*h)}
	for i := range m.Cells {
		m.Cells[i].Terrain = "plain"
	}
	for i, side := range []string{"blue", "red"} {
		for j, row := range []int{10, 32, 53} {
			m.Cells[row*w+26+43*i] = aiTown(side, side, []int{6, 8, 6}[j])
			m.Cells[row*w+40+15*i] = aiTown(side, "", 10)
		}
		for j := range 30 {
			id := fmt.Sprintf("%s%d", side, j)
			at := (2+2*j)*w + 36 + 23*i
			kind := []string{"cavalry", "infantry", "infantry", "artillery", "infantry"}[j%5]
			m.Units = append(m.Units, Unit{ID: id, Name: id, At: at, Kind: kind, Side: side, HP: 100, Morale: 100, Supply: 100})
		}
	}
	return m
}

func TestAIVictoryFog(t *testing.T) {
	m := aiVictoryField()
	for _, side := range []string{"blue", "red"} {
		s := New(m)
		before := aiOrders(s.ViewFor(side), side)
		for i := range s.Units {
			if s.Units[i].Side != side {
				s.Units[i].At = 10*m.Width + 47
				break
			}
		}
		if s.Vision(side)[10*m.Width+47] || !slices.Equal(before, aiOrders(s.ViewFor(side), side)) {
			t.Fatalf("Hidden troop changed %s orders", side)
		}
	}
}

func TestAIVictoryEmergency(t *testing.T) {
	m := testBoard()
	m.Cells[27].Objective = false
	m.Cells[1], m.Cells[7] = aiTown("blue", "blue", 5), aiTown("red", "red", 5)
	m.Cells[40] = aiTown("red", "", 2)
	m.VictoryTarget = 9
	m.Units[1].At = 2
	if err := Validate(m); err != nil {
		t.Fatal(err)
	}
	s := New(m)
	if err := s.Order("blue", "b", 40); err != nil {
		t.Fatal(err)
	}
	s.plan("blue", nil)
	if !slices.Equal(s.Units[0].Path, []int{1}) {
		t.Fatalf("Expected urgent return to headquarters, got %v", s.Units[0].Path)
	}
	s = New(m)
	s.Units[0].At, s.Units[0].HP = 1, 35
	s.refreshObservation()
	s.plan("blue", nil)
	if !s.Units[0].Fighting || s.Units[0].Stance == "withdraw" {
		t.Fatal("Last headquarters abandoned under fire")
	}
}

func TestAIVictoryKeepGarrison(t *testing.T) {
	m := aiVictoryField()
	at := 10*m.Width + 26
	m.Units[1].At = at
	s := New(m)
	for range 3 {
		s.plan("blue", nil)
		if u := s.Units[1]; u.Stance != "dig" || len(u.Path) > 0 {
			t.Fatalf("Garrison departed after the main force started marching: %+v", u)
		}
	}
}

func runAIVictory(t *testing.T, m Scenario, limit int) {
	t.Helper()
	if err := Validate(m); err != nil {
		t.Fatal(err)
	}
	for _, side := range []string{"blue", "red"} {
		s := New(m)
		var samples []time.Duration
		var sectors [3]int
		for s.Winner == "" && s.Minute < limit {
			start := time.Now()
			for range 8 {
				s.Step(side)
			}
			samples = append(samples, time.Since(start))
			if len(samples) == 1 {
				for _, u := range s.Units {
					if u.Side == side && len(u.Path) > 0 {
						sectors[(u.Path[len(u.Path)-1]/s.Width)*3/s.Height]++
					}
				}
			}
			if err := ValidateState(s); err != nil {
				t.Fatalf("Invalid state for %s at minute %d: %v", side, s.Minute, err)
			}
		}
		opening := samples[0]
		slices.Sort(samples)
		t.Logf("%s: units=%d sectors=%v winner=%s minute=%d points=%d enemy=%d opening=%v p95=%v peak=%v",
			side, len(m.Units), sectors, s.Winner, s.Minute, s.VictoryPoints(side), s.VictoryPoints(opposingSide(side)),
			opening, samples[(len(samples)*95-1)/100], samples[len(samples)-1])
		if slices.Contains(sectors[:], 0) || s.Winner != side {
			t.Errorf("Expected a three-sector advance and a win for %s", side)
		}
	}
}

func TestAIVictoryLarge(t *testing.T) {
	runAIVictory(t, aiVictoryField(), 1200)
}

func TestAIVictoryEast(t *testing.T) {
	if os.Getenv("WARGAME_AI_EAST") != "1" {
		t.Skip("Requires WARGAME_AI_EAST=1 and Node 24")
	}
	cmd := exec.Command("node", "--experimental-strip-types", "--input-type=module", "-e",
		"import {easternFront} from './east.ts'; process.stdout.write(JSON.stringify(easternFront))")
	cmd.Dir = "../../web/src"
	raw, err := cmd.Output()
	if err != nil {
		t.Fatal(err)
	}
	var m Scenario
	if err := json.Unmarshal(raw, &m); err != nil {
		t.Fatal(err)
	}
	runAIVictory(t, m, 2400)
}

func BenchmarkAIVictoryOpening8(b *testing.B) {
	m := aiVictoryField()
	b.ReportAllocs()
	for b.Loop() {
		b.StopTimer()
		s := New(m)
		b.StartTimer()
		for range 8 {
			s.Step("blue")
		}
	}
}
