package main

import (
	"context"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promhttp"
	"log/slog"
	"math"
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
	task := func(name, help string) *prometheus.GaugeVec {
		return prometheus.NewGaugeVec(prometheus.GaugeOpts{Name: name, Help: help, ConstLabels: prometheus.Labels{"operation": "analytics"}}, []string{"action"})
	}
	last := task("tf_task_timestamp_seconds", "Completion time of the last attempt, including failed attempts")
	ok := task("tf_task_success", "Result of the last attempt. No sample until actually attempted.")
	observed := func(action string, success bool) {
		last.WithLabelValues(action).SetToCurrentTime()
		setResult(ok.WithLabelValues(action), success)
	}
	labels := prometheus.Labels{"consumer": "analytics"}
	joined := prometheus.NewGauge(prometheus.GaugeOpts{Name: "tf_consumer_joined", Help: "Active membership in the consumer group", ConstLabels: labels})
	lag := prometheus.NewGauge(prometheus.GaugeOpts{Name: "tf_consumer_lag_records", Help: "Sum of remaining records from the committed offsets; NaN if unknown", ConstLabels: labels})
	lag.Set(math.NaN())
	reg.MustRegister(duration, batch, retries, last, ok, joined, lag)
	if addr := os.Getenv("METRICS_ADDR"); addr != "" {
		// Read the committed positions via the existing signed endpoint. A
		// control-plane outage must not block ingestion or report zero lag.
		go func() {
			ticker := time.NewTicker(10 * time.Second)
			defer ticker.Stop()
			for {
				select {
				case <-ctx.Done():
					return
				case <-ticker.C:
					n := quarantine.Client.Lag(ctx)
					if n == nil {
						lag.Set(math.NaN())
					} else {
						lag.Set(*n)
					}
					observed("lag", n != nil)
				}
			}
		}()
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
		c := kafka.Consumer{
			Sink: store.Writer{DB: conn}, Incidents: quarantine, Retried: retries.Inc,
			Inserted: func(n int, d time.Duration) { duration.Observe(d.Seconds()); batch.Observe(float64(n)) },
			Observed: observed, Joined: func(v bool) { setResult(joined, v) },
		}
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

func setResult(g prometheus.Gauge, value bool) {
	if value {
		g.Set(1)
	} else {
		g.Set(0)
	}
}
