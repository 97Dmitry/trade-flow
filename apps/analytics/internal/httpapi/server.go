package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promhttp"
	"tradeflow.local/analytics/internal/analytics"
	"tradeflow.local/analytics/internal/clickhouse"
	"tradeflow.local/analytics/internal/recovery"
)

var id = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

type summaryReport struct {
	analytics.Summary
	RateStatus string `json:"winRateStatus"`
}

func rate(s analytics.Summary, known bool) summaryReport {
	s.Percent = nil
	if !known || s.Won > s.Participated {
		return summaryReport{s, "incomplete"}
	}
	if s.Participated == 0 {
		return summaryReport{s, "none"}
	}
	s.Percent = analytics.Percent(s.Won, s.Participated)
	return summaryReport{s, "confirmed"}
}

func defects(status *recovery.Status, check clickhouse.Check) {
	if check.Conflicts > 0 {
		status.Add("PROJECTION_MISMATCH")
	}
	if check.Gaps > 0 {
		status.Add("INCOMPLETE_HISTORY")
	}
	if check.MissingDeadline > 0 {
		status.Add("MISSING_DEADLINE")
	}
}

type scope struct {
	jwt.RegisteredClaims
	Operation  string `json:"operation"`
	Org        string `json:"org"`
	Generation string `json:"generation"`
}

func authorized(header string, key []byte, operation, generation string) (string, bool) {
	raw, ok := strings.CutPrefix(header, "Bearer ")
	if !ok || len(key) < 32 || len(raw) > 2048 {
		return "", false
	}
	var c scope
	token, err := jwt.ParseWithClaims(raw, &c, func(*jwt.Token) (any, error) { return key, nil },
		jwt.WithValidMethods([]string{"HS256"}), jwt.WithExpirationRequired(), jwt.WithIssuedAt(),
		jwt.WithIssuer("tradeflow-api"), jwt.WithAudience("analytics"))
	if err != nil || !token.Valid || c.IssuedAt == nil || c.ExpiresAt == nil || c.ExpiresAt.Sub(c.IssuedAt.Time) > 30*time.Second ||
		!id.MatchString(c.Subject) || !id.MatchString(c.Org) || c.Operation != operation || c.Generation != generation {
		return "", false
	}
	return c.Org, true
}

type request struct {
	period              analytics.Period
	side, bucket, group string
	limit, cursor       uint64
}

func parse(u *url.URL, op string) (request, bool) {
	var q request
	params, err := url.ParseQuery(u.RawQuery)
	if err != nil {
		return q, false
	}
	allowed := []string{"from", "to"}
	if op == "history" {
		allowed = []string{"limit", "cursor"}
	} else if op == "turnover" {
		allowed = append(allowed, "side", "groupBy", "bucket")
	}
	for k, v := range params {
		if len(v) != 1 || !slices.Contains(allowed, k) || v[0] == "" {
			return q, false
		}
	}
	if op == "history" {
		q.limit = 25
		if params.Has("limit") {
			q.limit, err = strconv.ParseUint(params.Get("limit"), 10, 8)
		}
		if err != nil || q.limit < 1 || q.limit > 100 {
			return q, false
		}
		if params.Has("cursor") {
			q.cursor, err = strconv.ParseUint(params.Get("cursor"), 10, 53)
		}
		return q, err == nil
	}
	q.period, err = analytics.Range(params.Get("from"), params.Get("to"), true)
	if err != nil {
		return q, false
	}
	if op == "turnover" {
		q.side, q.bucket, q.group = params.Get("side"), params.Get("bucket"), params.Get("groupBy")
		if q.group == "" {
			q.group = "none"
		}
		return q, (q.side == "buy" || q.side == "sell") && (q.bucket == "day" || q.bucket == "month") && (q.group == "none" || q.group == "category")
	}
	return q, true
}

func write(w http.ResponseWriter, code int, data any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "private, no-store")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(data)
}
func reject(w http.ResponseWriter, status int, reason string) {
	write(w, status, map[string]string{"code": reason, "message": http.StatusText(status)})
}

func New(reader clickhouse.Reader, generation string, key []byte, control *recovery.Client) http.Handler {
	mux := http.NewServeMux()
	monitor := reader.Monitor()
	reg := prometheus.NewRegistry()
	latency := prometheus.NewHistogramVec(prometheus.HistogramOpts{Name: "tradeflow_analytics_report_seconds", Help: "Time spent serving scoped reports."}, []string{"operation"})
	verified := prometheus.NewGauge(prometheus.GaugeOpts{Name: "tradeflow_analytics_verified_timestamp_seconds", Help: "Last successful verification of this generation; 0 when unavailable."})
	reg.MustRegister(latency, verified)
	mux.Handle("GET /metrics", promhttp.HandlerFor(reg, promhttp.HandlerOpts{}))
	mux.HandleFunc("GET /health/live", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(200) })
	mux.HandleFunc("GET /health/ready", func(w http.ResponseWriter, r *http.Request) {
		ctx, done := context.WithTimeout(r.Context(), time.Second)
		defer done()
		if reader.DB.Ping(ctx) != nil {
			w.WriteHeader(503)
			return
		}
		w.WriteHeader(200)
	})
	seats := make(chan struct{}, 5)
	admitted := make(chan struct{}, 15)
	for pattern, op := range map[string]string{"summary": "summary", "turnover": "turnover", "activity": "activity", "auctions/{id}/price-history": "history"} {
		mux.HandleFunc("GET /analytics/"+pattern, func(w http.ResponseWriter, r *http.Request) {
			org, ok := authorized(r.Header.Get("Authorization"), key, op, generation)
			if !ok {
				reject(w, 401, "UNAUTHORIZED")
				return
			}
			q, ok := parse(r.URL, op)
			if !ok || op == "history" && !id.MatchString(r.PathValue("id")) {
				reject(w, 400, "INVALID_QUERY")
				return
			}
			// A pair of tabs may request several charts simultaneously. Admit a
			// short burst within the same total deadline, but bound queued work.
			ctx, cancel := context.WithTimeout(r.Context(), 3500*time.Millisecond)
			defer cancel()
			select {
			case admitted <- struct{}{}:
				defer func() { <-admitted }()
			default:
				reject(w, 503, "ANALYTICS_UNAVAILABLE")
				return
			}
			select {
			case seats <- struct{}{}:
				defer func() { <-seats }()
			case <-ctx.Done():
				reject(w, 503, "ANALYTICS_UNAVAILABLE")
				return
			case <-time.After(300 * time.Millisecond):
				reject(w, 503, "ANALYTICS_UNAVAILABLE")
				return
			}
			defer prometheus.NewTimer(latency.WithLabelValues(op)).ObserveDuration()
			// Measure before reading. A later position must not certify an older result.
			sctx, done := context.WithTimeout(ctx, 600*time.Millisecond)
			status := control.Status(sctx)
			done()
			if status.Blocked {
				reject(w, 503, "ANALYTICS_UNAVAILABLE")
				return
			}
			if status.LastVerified != nil {
				verified.Set(float64(status.LastVerified.Unix()))
			} else {
				verified.Set(0)
			}
			// Delivery incidents have no reliable time or organization bounds.
			delivery := status.ParticipationKnown()
			check := monitor.Before(ctx)
			defects(&status, check)
			var data any
			var err error
			switch op {
			case "summary":
				data, err = reader.Summary(ctx, org, q.period, false)
			case "turnover":
				data, err = reader.Turnover(ctx, org, q.period, q.side, q.bucket, q.group)
			case "activity":
				var a analytics.Activity
				a, err = reader.Activity(ctx, org, q.period)
				if a.Seller.Missing > 0 {
					status.Add("MISSING_DEADLINE")
				}
				data = a
			case "history":
				data, err = reader.History(ctx, org, r.PathValue("id"), q.cursor, q.limit)
			}
			if errors.Is(err, clickhouse.ErrNotParticipant) {
				reject(w, 404, "NOT_FOUND")
				return
			}
			// A later snapshot may invalidate an earlier observation. It can
			// never upgrade the freshness of the already computed report.
			unchanged := err == nil && monitor.Unchanged(ctx, check)
			if !unchanged {
				status.Add("TELEMETRY_UNAVAILABLE")
			}
			if summary, ok := data.(analytics.Summary); ok && err == nil {
				if !unchanged && check.Known && delivery {
					summary, check, err = monitor.RetrySummary(ctx, check, org, q.period)
					defects(&status, check)
				}
				data = rate(summary, delivery && check.Covers(org, q.period))
			}
			if err != nil || ctx.Err() != nil {
				slog.Warn("report unavailable", "operation", op, "errorType", fmt.Sprintf("%T", err), "cancelled", ctx.Err() != nil)
				reject(w, 503, "ANALYTICS_UNAVAILABLE")
				return
			}
			write(w, 200, map[string]any{"data": data, "meta": struct {
				recovery.Status
				Generation string    `json:"generation"`
				Computed   time.Time `json:"computedAt"`
			}{status, generation, time.Now().UTC()}})
		})
	}
	return mux
}
