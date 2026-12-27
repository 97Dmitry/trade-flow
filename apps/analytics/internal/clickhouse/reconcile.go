package clickhouse

import (
	"context"
	"errors"
	"fmt"
	"reflect"
	"strings"
	"time"

	"tradeflow.local/analytics/internal/analytics"
)

type Reference struct {
	Live     bool      `json:"live"`
	EventIDs []string  `json:"eventIds"`
	Bids     []Bid     `json:"bids"`
	Deals    []Deal    `json:"deals"`
	Lots     []Lot     `json:"lots"`
	Controls []Control `json:"controls"`
	Reports  []struct {
		ID      string            `json:"id"`
		Summary analytics.Summary `json:"summary"`
	} `json:"reports"`
}

func compare[T comparable](bad []string, kind string, expected, actual []T, key func(T) string) []string {
	index := make(map[string]T, len(actual))
	for _, v := range actual {
		id := key(v)
		if _, ok := index[id]; ok && len(bad) < 8 {
			bad = append(bad, kind+":"+id)
		}
		index[id] = v
	}
	for _, v := range expected {
		id := key(v)
		if value, ok := index[id]; (!ok || value != v) && len(bad) < 8 {
			bad = append(bad, kind+":"+id)
		}
		delete(index, id)
	}
	for _, v := range actual {
		id := key(v)
		if _, ok := index[id]; ok && len(bad) < 8 {
			bad = append(bad, kind+":"+id)
		}
	}
	return bad
}

// Reconcile runs in an offline tool. The serving process never accepts an
// organization list, nor can it query the transactional database.
func (r Reader) Reconcile(ctx context.Context, expected Reference) (map[string]int, error) {
	if expected.Bids == nil || expected.Deals == nil || expected.Lots == nil || expected.Reports == nil || expected.Controls == nil || expected.Live != (expected.EventIDs != nil) {
		return nil, errors.New("INCOMPLETE_REFERENCE")
	}
	s, err := r.Inspect(ctx)
	if err != nil {
		return nil, err
	}
	if expected.Live {
		if err := r.atSnapshot(ctx, expected, &s); err != nil {
			return nil, err
		}
	}
	var bad []string
	bad = compare(bad, "bid", expected.Bids, s.Bids, func(v Bid) string { return v.ID })
	bad = compare(bad, "deal", expected.Deals, s.Deals, func(v Deal) string { return v.ID })
	bad = compare(bad, "lot", expected.Lots, s.Lots, func(v Lot) string { return v.ID })
	controls, err := dimensions(s)
	if err != nil {
		return nil, err
	}
	bad = compare(bad, "control", expected.Controls, controls, func(v Control) string { return v.ID })
	period := analytics.Period{From: time.Unix(0, 0), To: time.Date(2200, 1, 1, 0, 0, 0, 0, time.UTC)}
	for _, org := range expected.Reports {
		if len(bad) >= 8 {
			break
		}
		var got analytics.Summary
		if expected.Live {
			got, err = snapshotSummary(s, org.ID)
		} else {
			got, err = r.Summary(ctx, org.ID, period, s.Conflicts+s.Gaps == 0)
		}
		if err != nil {
			return nil, err
		}
		if !reflect.DeepEqual(got, org.Summary) {
			bad = append(bad, "report:"+org.ID)
		}
	}
	if len(bad) > 0 || s.Gaps+s.Conflicts > 0 {
		return nil, fmt.Errorf("MISMATCH conflicts=%d gaps=%d %s", s.Conflicts, s.Gaps, strings.Join(bad, ","))
	}
	return map[string]int{"bids": len(s.Bids), "deals": len(s.Deals), "lots": len(s.Lots), "reports": len(expected.Reports), "controls": len(controls)}, nil
}
