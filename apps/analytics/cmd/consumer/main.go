package main

import (
	"context"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promhttp"
	"log/slog"
	"net/http"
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
	reg := prometheus.NewRegistry()
	duration := prometheus.NewHistogram(prometheus.HistogramOpts{Name: "tf_analytics_insert_seconds", Help: "Synchronous ClickHouse batch time"})
	batch := prometheus.NewHistogram(prometheus.HistogramOpts{Name: "tf_analytics_insert_rows", Help: "Facts per acknowledged insert", Buckets: []float64{1, 10, 100, 500, 1000, 2500, 5000}})
	retries := prometheus.NewCounter(prometheus.CounterOpts{Name: "tf_analytics_insert_retries_total", Help: "Retried batches"})
	reg.MustRegister(duration, batch, retries)
	if addr := os.Getenv("METRICS_ADDR"); addr != "" {
		mux := http.NewServeMux()
		mux.Handle("GET /metrics", promhttp.HandlerFor(reg, promhttp.HandlerOpts{}))
		srv := http.Server{Addr: addr, Handler: mux, ReadHeaderTimeout: 3 * time.Second, WriteTimeout: 5 * time.Second}
		go func() {
			if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
				slog.Error("metrics unavailable")
				stop()
			}
		}()
		defer srv.Close()
	}
	for ctx.Err() == nil {
		c := kafka.Consumer{Sink: store.Writer{DB: conn}, Incidents: quarantine, Retried: retries.Inc, Inserted: func(n int, d time.Duration) { duration.Observe(d.Seconds()); batch.Observe(float64(n)) }}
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
