package server

import (
	"encoding/json"
	"testing"
	"time"
)

// 模拟写队列已满，避免退出时再排一个空关闭包导致回执丢失。
func TestLeaveFinalPacket(t *testing.T) {
	for _, ended := range []bool{false, true} {
		c := &client{out: make(chan packet, 1)}
		c.out <- packet{data: []byte("pending")}
		done := make(chan struct{})
		sent := make(chan struct{})
		if ended {
			close(done)
		}
		go func() { defer close(sent); c.finishLeave(13, done) }()
		if !ended {
			if string((<-c.out).data) != "pending" {
				t.Fatal("Dropped queued message")
			}
		}
		select {
		case <-sent:
		case <-time.After(2 * time.Second):
			t.Fatal("Final send stalled")
		}
		if ended {
			if string((<-c.out).data) != "pending" {
				t.Fatal("Overwrote full queue")
			}
			continue
		}
		select {
		case p := <-c.out:
			var msg struct {
				Type      string
				RequestID int
			}
			if !p.final || json.Unmarshal(p.data, &msg) != nil || msg.Type != "left" || msg.RequestID != 13 {
				t.Fatal("Invalid final packet")
			}
		default:
			t.Fatal("Missing final packet")
		}
	}
}
