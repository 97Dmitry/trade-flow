package httpapi

import (
	"testing"

	"tradeflow.local/analytics/internal/analytics"
)

func TestWinRateStatus(t *testing.T) {
	for _, tc := range []struct {
		won, total uint64
		known      bool
		status     string
		want       float64
	}{
		{0, 0, true, "none", 0},
		{0, 0, false, "incomplete", 0},
		{1, 1, false, "incomplete", 0},
		{2, 1, true, "incomplete", 0},
		{0, 1, true, "confirmed", 0},
		{1, 3, true, "confirmed", 33.33},
		{2, 3, true, "confirmed", 66.67},
		{1, 1, true, "confirmed", 100},
	} {
		s := analytics.Summary{Won: tc.won, Participated: tc.total, Percent: analytics.Percent(1, 1)}
		got := rate(s, tc.known)
		if got.RateStatus != tc.status || (got.Percent != nil) != (tc.status == "confirmed") ||
			got.Percent != nil && *got.Percent != tc.want {
			t.Errorf("unexpected rate for %+v: %+v", tc, got)
		}
	}
}
