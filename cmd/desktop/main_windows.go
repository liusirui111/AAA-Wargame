//go:build desktop

package main

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"time"

	webview "github.com/jchv/go-webview2"
	"golang.org/x/sys/windows"
	"wargame/internal/server"
	assets "wargame/web"
)

var localAddress = "127.0.0.1:19147"
var profileFolder = "Front1914"

const defaultPublicGame = "https://example.invalid/wargame/"

var publicGame = defaultPublicGame

var title = "战线 1914"
var eastern = "false"

type desktop struct {
	engine *server.Server
	http   *http.Server
	entry  string
}

// 单人开局走进程内推演，只有多人请求连接固定的公网联机服务。
func newDesktop(data, address string) (*desktop, error) {
	return newDesktopWithTransport(data, address, http.DefaultTransport)
}

func newDesktopWithTransport(data, address string, online http.RoundTripper) (*desktop, error) {
	dist, err := fs.Sub(assets.Files, "dist")
	if err != nil {
		return nil, err
	}
	listener, err := net.Listen("tcp4", address)
	if err != nil {
		return nil, fmt.Errorf("Cannot open the game window. Check whether another instance is running. %w", err)
	}
	engine, err := server.New(filepath.Join(data, "rooms"))
	if err != nil {
		listener.Close()
		return nil, err
	}
	mux := http.NewServeMux()
	api := engine.Handler()
	mux.Handle("GET /api/", api)
	mux.Handle("GET /ws", api)
	proxyTarget, err := url.Parse(publicGame + "ws")
	if err != nil {
		listener.Close()
		engine.Close()
		return nil, err
	}
	proxy := &httputil.ReverseProxy{Transport: online, Rewrite: func(r *httputil.ProxyRequest) {
		r.Out.URL = proxyTarget
		r.Out.Host = proxyTarget.Host
		r.Out.Header.Set("Origin", proxyTarget.Scheme+"://"+proxyTarget.Host)
		r.Out.Header.Del("Cookie")
		r.Out.Header.Del("Authorization")
	}}
	local := "http://" + listener.Addr().String()
	// 联机入房前从同源地址读取公开规则，单机接口仍由本机引擎处理。
	mux.Handle("GET /online/room-rules", onlineRoomRules(local, online))
	mux.HandleFunc("GET /online", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Origin") != local || r.Header.Get("Upgrade") != "websocket" {
			http.Error(w, "Invalid game connection", http.StatusForbidden)
			return
		}
		proxy.ServeHTTP(w, r)
	})
	files := http.FileServer(http.FS(dist))
	mux.HandleFunc("GET /", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-cache")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'self'")
		files.ServeHTTP(w, r)
	})
	// 保持本机数据来源固定，重启后可沿用玩家设置和上一场的席位。
	nonce := rand.Text()
	launch := "/launch/" + nonce
	guard := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Referrer-Policy", "no-referrer")
		if r.Host != listener.Addr().String() {
			http.NotFound(w, r)
			return
		}
		if r.URL.Path == launch {
			http.SetCookie(w, &http.Cookie{Name: "front1914", Value: nonce, Path: "/", HttpOnly: true, SameSite: http.SameSiteStrictMode})
			http.Redirect(w, r, "/", http.StatusSeeOther)
			return
		}
		cookie, err := r.Cookie("front1914")
		if err != nil || cookie.Value != nonce {
			http.NotFound(w, r)
			return
		}
		mux.ServeHTTP(w, r)
	})
	srv := &http.Server{Handler: guard, ReadHeaderTimeout: 5 * time.Second, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 16 << 10}
	go func() {
		if err := srv.Serve(listener); !errors.Is(err, http.ErrServerClosed) {
			log.Printf("Desktop game service stopped: %v", err)
		}
	}()
	return &desktop{engine, srv, local + launch}, nil
}

func (d *desktop) close() {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	if err := d.http.Shutdown(ctx); err != nil {
		log.Print("Window shutdown failed: ", err)
	}
	d.engine.Close()
}

func runGame(home, address string, setup func(webview.WebView) error) error {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	d, err := newDesktop(home, address)
	if err != nil {
		return err
	}
	defer d.close()
	view := webview.NewWithOptions(webview.WebViewOptions{
		DataPath: filepath.Join(home, "profile"), AutoFocus: true,
		WindowOptions: webview.WindowOptions{Title: title, Width: 1440, Height: 900, Center: true, IconId: 2},
	})
	if view == nil {
		return errors.New("Cannot start WebView2. Install Microsoft Edge WebView2 Runtime.")
	}
	defer view.Destroy()
	view.SetSize(960, 600, webview.HintMin)
	if err := prepareWindow(view); err != nil {
		return err
	}
	if setup != nil {
		if err := setup(view); err != nil {
			return err
		}
	}
	view.Navigate(d.entry)
	view.Run()
	return nil
}

func main() {
	if len(os.Args) == 2 && (os.Args[1] == "--self-test" || os.Args[1] == "--self-test-online") {
		if os.Getenv("FRONT_TEST_EXPECT_EAST") == "1" &&
			(eastern != "true" || profileFolder != "Front1914-East" || localAddress != "127.0.0.1:19150") {
			log.Print("Desktop self-test requires the Eastern edition.")
			os.Exit(1)
		}
		if err := verifyGame(os.TempDir(), os.Args[1] == "--self-test-online", os.Args[1]); err != nil {
			log.Print("Desktop self-test failed: ", err)
			os.Exit(1)
		}
		if eastern == "true" {
			log.Print("Desktop self-test passed: Eastern edition")
		} else {
			log.Print("Desktop self-test passed: visible canvas, rendered terrain, game commands and room lifecycle")
		}
		return
	}
	home := filepath.Join(os.Getenv("LOCALAPPDATA"), profileFolder)
	if err := os.MkdirAll(home, 0700); err != nil {
		message(err)
		return
	}
	f, err := os.OpenFile(filepath.Join(home, "desktop.log"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0600)
	if err != nil {
		message(err)
		return
	}
	defer f.Close()
	log.SetOutput(f)
	if err := runGame(home, localAddress, nil); err != nil {
		log.Print(err)
		message(err)
	}
}

func message(err error) {
	text, _ := windows.UTF16PtrFromString(err.Error())
	heading, _ := windows.UTF16PtrFromString(title)
	windows.MessageBox(0, text, heading, 0x10)
}
