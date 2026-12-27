package clickhouse

import (
	"context"
	_ "embed"
	"time"

	"tradeflow.local/analytics/internal/analytics"
)

//go:embed queries/integrity.sql
var integritySQL string

type Integrity struct {
	Conflicts, Gaps, MissingDeadline uint64
	undated                          uint64
	settled                          []int64
	sellers                          []string
}

func (h *Integrity) fields() []any {
	return []any{&h.Conflicts, &h.Gaps, &h.MissingDeadline, &h.undated, &h.settled, &h.sellers}
}

// This immutable, bounded list belongs to the generation and its revision.
// The result for a particular company and interval is never cached.
func (c Check) Covers(org string, p analytics.Period) bool {
	if !c.Known || c.Conflicts != 0 || c.undated != 0 || len(c.settled) > 4096 ||
		len(c.settled) != len(c.sellers) || (c.Gaps > 0 && len(c.settled) == 0) {
		return false
	}
	for i, ms := range c.settled {
		at := time.UnixMilli(ms)
		if !at.Before(p.From) && at.Before(p.To) && c.sellers[i] != org {
			return false
		}
	}
	return true
}

func (r Reader) Health(ctx context.Context) (Integrity, error) {
	var h Integrity
	err := r.DB.QueryRow(ctx, integritySQL).Scan(h.fields()...)
	return h, err
}

// A generation has four append-only inputs. These unfiltered counts come
// from MergeTree metadata and do not change when parts merge.
type revision [4]uint64

func (r Reader) revision(ctx context.Context) (revision, error) {
	var v revision
	err := r.DB.QueryRow(ctx, `
		SELECT
			(SELECT count() FROM events),
			(SELECT count() FROM baseline_lots),
			(SELECT count() FROM baseline_bids),
			(SELECT count() FROM baseline_deals)
	`).Scan(&v[0], &v[1], &v[2], &v[3])
	return v, err
}

// Monitor is owned by one API handler bound to one generation. A burst of
// charts shares the same check. Never share report data or broker positions.
type Monitor struct {
	reader   Reader
	checking chan struct{}
	version  revision
	result   Integrity
	expires  time.Time
}

func (r Reader) Monitor() *Monitor {
	return &Monitor{reader: r, checking: make(chan struct{}, 1)}
}

type Check struct {
	Integrity
	version revision
	Known   bool
}

func (m *Monitor) Before(ctx context.Context) Check {
	ctx, cancel := context.WithTimeout(ctx, time.Second)
	defer cancel()
	select {
	case m.checking <- struct{}{}:
		defer func() { <-m.checking }()
	case <-ctx.Done():
		return Check{}
	}
	v, err := m.reader.revision(ctx)
	if err != nil {
		return Check{}
	}
	if v != m.version || !time.Now().Before(m.expires) {
		h, err := m.reader.Health(ctx)
		if err != nil {
			return Check{}
		}
		m.version, m.result, m.expires = v, h, time.Now().Add(time.Second)
	}
	return Check{m.result, v, true}
}

func (m *Monitor) Unchanged(ctx context.Context, before Check) bool {
	if !before.Known {
		return false
	}
	v, err := m.reader.revision(ctx)
	return err == nil && v == before.version
}

// A busy event stream may change between the two metadata reads. Recompute
// once using the same MergeTree snapshot for every reference to events. The
// three independent baseline tables must stay unchanged throughout.
func (m *Monitor) RetrySummary(ctx context.Context, before Check, org string, p analytics.Period) (analytics.Summary, Check, error) {
	var current Check
	s, err := m.reader.summary(ctx, org, p, false, &current.Integrity)
	if err == nil {
		v, readErr := m.reader.revision(ctx)
		current.Known = before.Known && readErr == nil && v[1] == before.version[1] &&
			v[2] == before.version[2] && v[3] == before.version[3]
	}
	return s, current, err
}
