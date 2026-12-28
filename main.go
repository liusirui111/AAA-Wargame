package main

import (
	"context"
	"errors"
	"flag"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"wargame/internal/server"
)

func main() {
	address := flag.String("addr", "127.0.0.1:19146", "HTTP listen address")
	dir := flag.String("data", "data/rooms", "Private room storage directory")
	web := flag.String("web", "web/dist", "Built web application directory")
	flag.Parse()
	if _, err := os.Stat(filepath.Join(*web, "index.html")); err != nil {
		log.Fatal("Web build missing. Run npm run build inside web first. ", err)
	}
	game, err := server.New(*dir)
	if err != nil {
		log.Fatal("Failed to open room storage: ", err)
	}
	defer game.Close()
	mux := http.NewServeMux()
	api := game.Handler()
	mux.Handle("GET /api/", api)
	mux.Handle("GET /ws", api)
	// 静态资源与房间存档使用完全独立的目录，禁止列举子目录。
	files := http.FileServer(http.Dir(*web))
	mux.HandleFunc("GET /", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/" && r.URL.Path[len(r.URL.Path)-1] == '/' {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Cache-Control", "no-cache")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'self'")
		files.ServeHTTP(w, r)
	})
	h := http.Server{Addr: *address, Handler: mux, ReadHeaderTimeout: 5 * time.Second, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 16 << 10}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	done := make(chan struct{})
	go func() {
		<-ctx.Done()
		defer close(done)
		deadline, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if err := h.Shutdown(deadline); err != nil {
			log.Println("HTTP shutdown failed:", err)
		}
	}()
	log.Print("Listening on ", *address)
	if err = h.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
		log.Fatal("HTTP service failed: ", err)
	}
	<-done
}
