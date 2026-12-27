package main

import (
	"context"
	"log/slog"
	"os"
	"os/signal"
	"syscall"
	"time"

	store "tradeflow.local/analytics/internal/clickhouse"
	"tradeflow.local/analytics/internal/kafka"
	"tradeflow.local/analytics/internal/recovery"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	g := os.Getenv("CH_GENERATION")
	conn, err := store.Open(g, "writer")
	if err != nil || g == "" {
		slog.Error("invalid writer configuration")
		os.Exit(1)
	}
	defer conn.Close()
	quarantine := kafka.Quarantine{Client: recovery.New(g)}
	for ctx.Err() == nil {
		c := kafka.Consumer{Sink: store.Writer{DB: conn}, Incidents: quarantine}
		if err = c.Run(ctx, g); err != nil && ctx.Err() == nil {
			slog.Warn("consumer stopped before offset commit", "code", "READER_RESTART")
			select {
			case <-ctx.Done():
				return
			case <-time.After(2 * time.Second):
			}
		}
	}
}
