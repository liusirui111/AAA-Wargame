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

// 固定规模和地形，便于在正式大地图调整部署后仍能比较同一负载。
func aiLargeField() Scenario {
	const w, h = 84, 54
	m := Scenario{Name: "多线演习", Width: w, Height: h, Cells: make([]Cell, w*h)}
	for at := range m.Cells {
		x, y := at%w, at/w
		c := Cell{Terrain: "plain", Road: x%12 == 6 || y%9 == 0}
		if (x+3*y)%11 == 0 {
			c.Terrain = "forest"
		}
		if y == 27 {
			c = Cell{Terrain: "river"}
			if x%12 == 6 {
				c = Cell{Terrain: "bridge", Objective: true, Road: true}
			}
		}
		m.Cells[at] = c
	}
	for i, side := range []string{"blue", "red"} {
		row := 9 + 36*i
		for j := range 6 {
			m.Cells[row*w+7+j*14] = Cell{Terrain: "town", Road: true, Objective: true, Owner: side}
		}
		for j := range 27 {
			id := fmt.Sprintf("%s%d", side, j)
			kind := []string{"infantry", "cavalry", "infantry", "artillery", "infantry"}[j%5]
			at := (row+2-4*i)*w + 2 + 3*j
			m.Units = append(m.Units, Unit{ID: id, Name: id, Kind: kind, Side: side, At: at, HP: 100, Morale: 100, Supply: 100})
		}
	}
	return m
}

// 显式联调时通过标准输出加载前端原图，常规引擎测试无需安装前端环境。
func aiMeasuredField(t testing.TB) Scenario {
	if os.Getenv("WARGAME_AI_GRAND") != "1" {
		return aiLargeField()
	}
	cmd := exec.Command("node", "--experimental-strip-types", "--input-type=module", "-e",
		"import {grandCampaign} from './grand.ts'; process.stdout.write(JSON.stringify(grandCampaign))")
	cmd.Dir = "../../web/src"
	raw, err := cmd.Output()
	if err != nil {
		t.Fatal(err)
	}
	var m Scenario
	if err := json.Unmarshal(raw, &m); err != nil {
		t.Fatal(err)
	}
	if err := Validate(m); err != nil {
		t.Fatal(err)
	}
	return m
}

func BenchmarkAILargeOpening8(b *testing.B) {
	m := aiMeasuredField(b)
	b.ReportAllocs()
	for b.Loop() {
		b.StopTimer()
		s := New(m)
		b.StartTimer()
		for range 8 {
			s.Step("red")
		}
	}
}

func TestAILargeGrand(t *testing.T) {
	if os.Getenv("WARGAME_AI_GRAND") != "1" {
		t.Skip("Grand campaign integration requires WARGAME_AI_GRAND=1 and Node 24")
	}
	m := aiMeasuredField(t)
	objectives := 0
	for _, c := range m.Cells {
		if c.Objective {
			objectives++
		}
	}
	t.Logf("Map %dx%d objectives=%d units=%d", m.Width, m.Height, objectives, len(m.Units))
	for _, side := range []string{"blue", "red"} {
		s := New(m)
		var windows []time.Duration
		var sectors [3]int
		for s.Winner == "" && s.Minute < 1200 {
			start := time.Now()
			for range 8 {
				s.Step(side)
			}
			windows = append(windows, time.Since(start))
			if len(windows) == 1 {
				for _, u := range s.Units {
					if u.Side == side && len(u.Path) > 0 {
						end := u.Path[len(u.Path)-1]
						sectors[(end%s.Width)*3/s.Width]++
					}
				}
			}
			if err := ValidateState(s); err != nil {
				t.Fatal(err)
			}
		}
		first := windows[0]
		slices.Sort(windows)
		t.Logf("%s: sectors=%v winner=%s minute=%d windows=%d opening=%v median=%v p95=%v peak=%v", side, sectors, s.Winner, s.Minute, len(windows), first, windows[len(windows)/2], windows[(len(windows)*95-1)/100], windows[len(windows)-1])
		if slices.Contains(sectors[:], 0) || s.Winner != side {
			t.Errorf("Expected a three-sector advance and victory for %s", side)
		}
	}
}

func TestAILargeEightMinutes(t *testing.T) {
	m := aiLargeField()
	if err := Validate(m); err != nil {
		t.Fatal(err)
	}
	s := New(m)
	var samples []time.Duration
	for range 40 {
		start := time.Now()
		for range 8 {
			s.Step("red")
		}
		samples = append(samples, time.Since(start))
		if err := ValidateState(s); err != nil {
			t.Fatal(err)
		}
		if s.Winner != "" {
			break
		}
	}
	first := samples[0]
	slices.Sort(samples)
	t.Logf("8-minute windows=%d opening=%v median=%v p95=%v peak=%v", len(samples), first, samples[len(samples)/2], samples[(len(samples)*95-1)/100], samples[len(samples)-1])
	if s.Winner != "red" {
		t.Fatalf("Expected AI to defeat idle opposition, minute=%d winner=%s", s.Minute, s.Winner)
	}
	t.Logf("Winner %s at minute %d", s.Winner, s.Minute)
}

func TestAILargeFronts(t *testing.T) {
	for _, side := range []string{"blue", "red"} {
		s := New(aiLargeField())
		s.plan(side, nil)
		destinations := make(map[int]bool)
		guns := make(map[int]bool)
		bridges := 0
		for _, u := range s.Units {
			if len(u.Path) == 0 {
				continue
			}
			at := u.Path[len(u.Path)-1]
			if u.Side != side || destinations[at] {
				t.Fatalf("Invalid or duplicate assignment to %d by %s", at, u.ID)
			}
			destinations[at] = true
			if s.Cells[at].Terrain == "bridge" {
				bridges++
			}
			if u.Kind == "artillery" {
				for i, c := range s.Cells {
					if c.Terrain == "bridge" && s.distance(at, i) == 3 {
						guns[i] = true
					}
				}
			}
		}
		t.Logf("%s: moving=%d crossings=%d artillery fronts=%d", side, len(destinations), bridges, len(guns))
		if bridges < 6 || len(guns) < 3 || len(destinations) < 20 {
			t.Fatal("Expected a broad advance with distributed artillery")
		}
	}
}

func TestAILargeFog(t *testing.T) {
	m := aiLargeField()
	a := New(m)
	a.plan("red", nil)
	// 将一个不可见敌兵放在一条既有路线的中途，双方的公开旗色保持不变。
	for _, u := range a.Units {
		if u.Side != "red" || len(u.Path) < 12 {
			continue
		}
		at := u.Path[9]
		if a.Cells[at].Objective || a.Vision("red")[at] {
			continue
		}
		m.Units[0].At = at
		b := New(m)
		b.plan("red", []int{1})
		for i, v := range a.Units {
			if v.Side == "red" && !slices.Equal(v.Path, b.Units[i].Path) {
				t.Fatalf("Unseen blocker changed path for %s", v.ID)
			}
		}
		return
	}
	t.Fatal("No hidden waypoint in fixture")
}
