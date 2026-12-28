//go:build desktop

package main

import (
	"context"
	_ "embed"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"time"

	webview "github.com/jchv/go-webview2"
	"golang.org/x/sys/windows"
)

//go:embed smoke.js
var verification string

func verificationTimeout(online bool) time.Duration {
	if online {
		// 联机自检还要读取公开规则、恢复房主席位并确认释放。
		return 110 * time.Second
	}
	return 60 * time.Second
}

// 在独立的临时资料目录运行同一份桌面程序，避免使用已有席位及玩家存档。
func verifyGame(root string, online bool, args ...string) (result error) {
	// 浏览器的文件映射随宿主进程退出才释放。仅在自测时由父进程负责回收测试目录。
	if dir := os.Getenv("FRONT_TEST_PROFILE"); dir != "" {
		return verifyWindow(dir, online)
	}
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	home, err := os.MkdirTemp(root, "desktop-test-")
	if err != nil {
		return err
	}
	// 窗口销毁后，浏览器进程还需要短暂时间关闭临时资料目录中的文件。
	defer func(dir string) {
		deadline := time.Now().Add(6 * time.Second)
		for {
			err := os.RemoveAll(dir)
			if err == nil {
				return
			}
			locked := errors.Is(err, windows.ERROR_ACCESS_DENIED) || errors.Is(err, windows.ERROR_SHARING_VIOLATION) || errors.Is(err, windows.ERROR_DIR_NOT_EMPTY)
			if !locked || time.Now().After(deadline) {
				result = errors.Join(result, err)
				return
			}
			time.Sleep(100 * time.Millisecond)
		}
	}(home)
	home, err = filepath.Abs(home)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), verificationTimeout(online)+10*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, exe, args...)
	cmd.Env = append(os.Environ(), "FRONT_TEST_PROFILE="+home)
	if out, err := cmd.CombinedOutput(); err != nil {
		return fmt.Errorf("Desktop verification process failed: %w: %s", err, out)
	}
	return nil
}

func verifyWindow(home string, online bool) error {
	done := make(chan string, 1)
	var timer *time.Timer
	err := runGame(home, "127.0.0.1:0", func(view webview.WebView) error {
		finish := func(result string) {
			select {
			case done <- result:
				view.Dispatch(view.Terminate)
			default:
			}
		}
		if err := view.Bind("testOutcome", finish); err != nil {
			return err
		}
		if online {
			view.Init("window.testOnline=true")
		}
		view.Init(verification)
		timer = time.AfterFunc(verificationTimeout(online), func() { finish("Window did not report a result") })
		return nil
	})
	if timer != nil {
		timer.Stop()
	}
	if err != nil {
		return err
	}
	select {
	case r := <-done:
		if r != "ok" {
			return errors.New(r)
		}
	default:
		return errors.New("Game window closed early")
	}
	return nil
}
