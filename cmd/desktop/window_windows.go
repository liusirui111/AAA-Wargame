//go:build desktop

package main

import (
	"crypto/sha256"
	"encoding/hex"
	"unsafe"

	webview "github.com/jchv/go-webview2"
	"golang.org/x/sys/windows"
)

// 标识只用于区分桌面联机恢复记录，保留路径及查询串差异，避免跨服复用席位。
func serverIdentityScript(base string) string {
	sum := sha256.Sum256([]byte("front1914:online:v1\x00" + base))
	return `window.frontServerId = "` + hex.EncodeToString(sum[:]) + `";`
}

type rect struct{ Left, Top, Right, Bottom int32 }
type monitorInfo struct {
	Size         uint32
	Bounds, Work rect
	Flags        uint32
}

// 保存窗口边框和所在显示器，退出全屏时还原进入前的位置和尺寸。
func prepareWindow(view webview.WebView) error {
	user := windows.NewLazySystemDLL("user32.dll")
	show := user.NewProc("ShowWindow")
	setStyle := user.NewProc("SetWindowLongW")
	position := user.NewProc("SetWindowPos")
	h := uintptr(view.Window())
	var bounds rect
	var oldStyle uintptr
	var maximized, full bool
	show.Call(h, 3)
	view.Init(serverIdentityScript(publicGame))
	view.Init("window.frontDesktop = " + `"` + publicGame + `"`)
	return view.Bind("toggleFrontScreen", func() bool {
		styleIndex := ^uintptr(15)
		if !full {
			monitor, _, _ := user.NewProc("MonitorFromWindow").Call(h, 2)
			var info monitorInfo
			info.Size = uint32(unsafe.Sizeof(info))
			ok, _, _ := user.NewProc("GetMonitorInfoW").Call(monitor, uintptr(unsafe.Pointer(&info)))
			if ok == 0 {
				return false
			}
			zoomed, _, _ := user.NewProc("IsZoomed").Call(h)
			maximized = zoomed != 0
			if maximized {
				show.Call(h, 9)
			}
			user.NewProc("GetWindowRect").Call(h, uintptr(unsafe.Pointer(&bounds)))
			oldStyle, _, _ = user.NewProc("GetWindowLongW").Call(h, styleIndex)
			setStyle.Call(h, styleIndex, oldStyle&^0x00cf0000)
			b := info.Bounds
			position.Call(h, 0, uintptr(b.Left), uintptr(b.Top), uintptr(b.Right-b.Left), uintptr(b.Bottom-b.Top), 0x24)
		} else {
			setStyle.Call(h, styleIndex, oldStyle)
			position.Call(h, 0, uintptr(bounds.Left), uintptr(bounds.Top), uintptr(bounds.Right-bounds.Left), uintptr(bounds.Bottom-bounds.Top), 0x24)
			if maximized {
				show.Call(h, 3)
			}
		}
		full = !full
		return full
	})
}
