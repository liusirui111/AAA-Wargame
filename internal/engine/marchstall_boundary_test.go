package engine

import (
	"fmt"
	"slices"
	"testing"
)

// 最后三支蓝军位于同一个三角形，最高下标占用判环标记的第六十四位。
func TestPassageLastUnitCycle(t *testing.T) {
	m := wideField(12, 10)
	blue, red := m.Units[0], m.Units[1]
	m.Units = make([]Unit, 64)
	for i := range m.Units {
		u := blue
		switch {
		case i < 32:
			u = red
			u.At = 119 - i
		case i < 61:
			u.At = 24 + i - 32
		default:
			u.At = []int{0, 1, 12}[i-61]
		}
		u.ID = fmt.Sprintf("u%d", i+1)
		m.Units[i] = u
	}
	if err := Validate(m); err != nil {
		t.Fatal(err)
	}
	s := New(m)
	s.Units[61].follow([]int{1})
	s.Units[62].follow([]int{12})
	s.Units[63].follow([]int{0})
	if err := ValidateState(s); err != nil {
		t.Fatal(err)
	}
	targets := s.contacts()
	for i := 61; i < 64; i++ {
		if s.passingAlly(i, targets) {
			t.Fatalf("Closed cycle accepted at index %d", i)
		}
	}
	s.Units[63].follow([]int{13})
	if err := ValidateState(s); err != nil {
		t.Fatal(err)
	}
	if !s.passingAlly(61, targets) {
		t.Fatal("Open chain through final unit rejected")
	}
	extra := blue
	extra.ID, extra.At = "u65", 14
	m.Units = append(m.Units, extra)
	s.Units = append(s.Units, extra)
	for _, err := range []error{Validate(m), ValidateState(s)} {
		if err == nil || err.Error() != "Invalid unit count" {
			t.Fatalf("Expected unit cap error, got %v", err)
		}
	}
}

// 真实接敌时仍应停步，纵队判断要检查末端部队自己的射击目标。
func TestPassageFiringFront(t *testing.T) {
	m := passageField(0, 1, 2)
	m.Units[1].At = 3
	s := New(m)
	s.Units[2].follow([]int{2})
	s.Units[3].follow([]int{10})
	targets := s.contacts()
	if targets[2] >= 0 || targets[3] != 1 || s.passingAlly(2, targets) || s.passingAlly(3, targets) {
		t.Fatal("Firing unit considered mobile")
	}
	advance(t, s, 1)
	if u := s.Units[3]; u.At != 2 || u.Progress != 0 || !slices.Equal(u.Path, []int{10}) {
		t.Fatalf("Firing unit moved or lost order: %+v", u)
	}
}

func TestPassageFollowKeepsQueue(t *testing.T) {
	u := Unit{Path: []int{1, 2}, Waypoints: []int{3, 4}, Progress: 0.5}
	for _, tc := range []struct {
		path     []int
		progress float64
	}{{[]int{1, 9}, 0.5}, {[]int{8}, 0}, {nil, 0}} {
		u.follow(tc.path)
		if u.Progress != tc.progress || !slices.Equal(u.Waypoints, []int{3, 4}) || !slices.Equal(u.Path, tc.path) {
			t.Fatalf("Unexpected replan: %+v", u)
		}
	}
	u.setPath(nil)
	if len(u.Waypoints) != 0 {
		t.Fatal("Explicit cancellation retained queued orders")
	}
}
