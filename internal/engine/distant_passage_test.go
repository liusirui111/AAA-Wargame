package engine

import (
	"bytes"
	"encoding/json"
	"slices"
	"testing"
)

func TestDistantPassage(t *testing.T) {
	for _, tc := range []struct {
		start, via, exit int
		path             []int
	}{{0, 3, 4, []int{1, 2, 3, 4}}, {4, 1, 0, []int{3, 2, 1, 0}}, {0, 17, 25, []int{8, 17, 25}}} {
		s := New(passageField(tc.start, tc.via))
		if err := s.Order("blue", "b", tc.via); err == nil {
			t.Fatal("Ordinary order accepted friendly endpoint")
		}
		activate(t, s, "pass-through", (tc.via+1)*passageStride+tc.exit)
		if !slices.Equal(s.Units[0].Path, tc.path) {
			t.Fatalf("Unexpected path %v", s.Units[0].Path)
		}
		advance(t, s, 24*(len(tc.path)-1))
		if s.Units[0].At == tc.via {
			t.Fatal("Stacked on friendly unit")
		}
		advance(t, s, 24)
		if s.Units[0].At != tc.exit {
			t.Fatal("Missed landing")
		}
	}
}
func TestDistantPassageFogAndChanges(t *testing.T) {
	for _, enemy := range []int{3, 47} {
		s := New(passageField(0, 6))
		s.Units[1].At = enemy
		if s.Vision("blue")[enemy] {
			t.Fatal("Invalid fog fixture")
		}
		activate(t, s, "pass-through", 7*passageStride+7)
		if !slices.Equal(s.Units[0].Path, []int{1, 2, 3, 4, 5, 6, 7}) {
			t.Fatal("Fog changed route")
		}
	}
	s := New(passageField(0, 3, 4))
	issue(t, s, 0, 8)
	for _, cmd := range []int{4*passageStride + 4, 4*passageStride + 1, passageStride, 99999999} {
		before, _ := json.Marshal(s)
		if s.Tactic("blue", "b", "pass-through", cmd) == nil {
			t.Fatal("Accepted stale or invalid crossing")
		}
		after, _ := json.Marshal(s)
		if !bytes.Equal(before, after) {
			t.Fatal("Rejected crossing changed orders")
		}
	}
	activate(t, s, "pass-through", 4*passageStride+11)
	if !slices.Equal(s.Units[0].Path, []int{1, 2, 3, 11}) {
		t.Fatal("Nearest free landing missed")
	}
}
