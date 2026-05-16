package main

import (
	"context"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"any-reverse/internal/accounts"
	"any-reverse/internal/api"
	"any-reverse/internal/channels"
	_ "any-reverse/internal/channels/freebuff"
	"any-reverse/internal/logs"
	"any-reverse/internal/metrics"
	"any-reverse/internal/orchestration"
	"any-reverse/internal/session"
	"any-reverse/internal/storage"
	"any-reverse/internal/transport"
	"any-reverse/internal/usage"
	"any-reverse/web"
)

func main() {
	cfg := loadConfig()

	db, err := storage.Open(cfg.DBPath)
	if err != nil {
		log.Fatalf("storage: %v", err)
	}
	defer db.Close()

	registry := channels.NewRegistry()
	if err := registry.RegisterBuiltins(); err != nil {
		log.Fatalf("channels: %v", err)
	}

	accountRepo := accounts.NewRepo(db)
	pool := accounts.NewPool(accountRepo)

	tp := transport.New(
		transport.WithTimeout(60*time.Second),
		transport.WithBodyPreviewBytes(8192),
	)

	sm := session.NewManager(registry, pool, tp, session.Config{
		WaitOnFull:   cfg.WaitOnFull,
		ReapInterval: 30 * time.Second,
	})

	logRepo := logs.NewRepo(db)
	metricsAgg := metrics.NewAggregator()
	usageRecorder := usage.NewRecorder(logRepo, metricsAgg, pool)

	runner := orchestration.NewRunner(registry, sm, tp, usageRecorder)
	adminHandler := api.NewAdminHandler(registry, pool, sm, logRepo, metricsAgg, tp)
	proxyHandler := api.NewProxyHandler(registry, runner)

	mux := api.BuildRouter(adminHandler, proxyHandler, web.FS)
	server := &http.Server{
		Addr:    cfg.ListenAddr,
		Handler: withRequestLogger(mux),
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	go sm.Run(ctx)
	go logRepo.Run(ctx)

	go func() {
		log.Printf("gateway: listening on %s", cfg.ListenAddr)
		if err := server.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("http: %v", err)
		}
	}()

	<-ctx.Done()
	log.Printf("gateway: shutting down")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_ = server.Shutdown(shutdownCtx)
}

type config struct {
	ListenAddr string
	DBPath     string
	WaitOnFull bool
}

func loadConfig() config {
	c := config{
		ListenAddr: getenv("LISTEN_ADDR", ":8080"),
		DBPath:     getenv("DB_PATH", "./any-reverse.db"),
		WaitOnFull: getenv("SESSION_WAIT_ON_FULL", "false") == "true",
	}
	return c
}

func getenv(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func withRequestLogger(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		started := time.Now()
		rw := &statusWriter{ResponseWriter: w, status: 200}
		h.ServeHTTP(rw, r)
		log.Printf("http %s %s -> %d %dms", r.Method, r.URL.Path, rw.status, time.Since(started).Milliseconds())
	})
}

type statusWriter struct {
	http.ResponseWriter
	status int
}

func (w *statusWriter) WriteHeader(code int) {
	w.status = code
	w.ResponseWriter.WriteHeader(code)
}
