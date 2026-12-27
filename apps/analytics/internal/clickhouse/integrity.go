package clickhouse

import (
	"context"
	_ "embed"
	"time"
)

//go:embed queries/integrity.sql
var integritySQL string

type Integrity struct {
	Conflicts, Gaps, MissingDeadline uint64
}

func (r Reader) Health(ctx context.Context) (Integrity, error) {
	var h Integrity
	err := r.DB.QueryRow(ctx, integritySQL).Scan(&h.Conflicts, &h.Gaps, &h.MissingDeadline)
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
