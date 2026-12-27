package main

import (
	"context"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"
	"tradeflow.local/analytics/internal/clickhouse"
	"tradeflow.local/analytics/internal/httpapi"
	"tradeflow.local/analytics/internal/recovery"
)

func main() {
	g, key := os.Getenv("CH_GENERATION"), []byte(os.Getenv("ANALYTICS_KEY"))
	db, err := clickhouse.Open(g, "reader")
	if err != nil || g == "" || len(key) < 32 {
		log.Fatal("invalid analytics configuration")
	}
	defer db.Close()
	addr := os.Getenv("HTTP_ADDR")
	if addr == "" {
		addr = ":8090"
	}
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		log.Fatal("analytics listen failed")
	}
	server := http.Server{Handler: httpapi.New(clickhouse.Reader{DB: db}, g, key, recovery.New(g)), ReadHeaderTimeout: 3 * time.Second,
		IdleTimeout: 30 * time.Second, WriteTimeout: 6 * time.Second, MaxHeaderBytes: 16384}
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, os.Interrupt)
	defer stop()
	finished := make(chan error, 1)
	go func() { finished <- server.Serve(ln) }()
	fmt.Println(ln.Addr())
	select {
	case <-ctx.Done():
		end, cancel := context.WithTimeout(context.Background(), 6*time.Second)
		defer cancel()
		_ = server.Shutdown(end)
	case <-finished:
		log.Fatal("analytics server stopped")
	}
}
