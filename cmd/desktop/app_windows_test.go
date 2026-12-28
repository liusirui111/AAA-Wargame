//go:build desktop

package main

import (
	"os"
	"testing"
)

// 使用独立窗口和临时存档验证打包进程序的界面与推演服务，避免触及玩家数据。
func TestNativeGame(t *testing.T) {
	if os.Getenv("FRONT_TEST_WINDOW") != "1" {
		t.Skip("Window test is disabled")
	}
	if err := verifyGame(t.TempDir(), os.Getenv("FRONT_TEST_ONLINE") == "1", "-test.run=^TestNativeGame$"); err != nil {
		t.Fatal(err)
	}
}
