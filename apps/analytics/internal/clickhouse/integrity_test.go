package clickhouse

import (
	"context"
	"fmt"
	"os"
	"regexp"
	"strings"
	"sync"
	"testing"
	"time"

	"tradeflow.local/analytics/internal/analytics"
)

// The isolated HTTP suite appends a real February delivery after the first read.
func TestRevisionBarrier(t *testing.T) {
	revisionBarrier(t, false)
}

func TestSellerRevision(t *testing.T) {
	revisionBarrier(t, true)
}

func revisionBarrier(t *testing.T, seller bool) {
	if os.Getenv("TF_SUMMARY_ORG") == "" {
		t.Skip("requires isolated analytics runner")
	}
	if len(os.Getenv("TF_RUN")) != 16 || !strings.HasPrefix(os.Getenv("CH_ADDR"), "127.0.0.1:") {
		t.Fatal("isolated reader required")
	}
	db, err := Open("g0001", "reader")
	if err != nil {
		t.Fatal("reader unavailable")
	}
	defer db.Close()
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
	defer cancel()
	edge := time.Date(2025, 2, 1, 0, 0, 0, 0, time.UTC)
	january := analytics.Period{From: edge.Add(-time.Millisecond), To: edge}
	org := os.Getenv("TF_SUMMARY_ORG")
	reader := Reader{DB: db}
	monitor := reader.Monitor()
	before := monitor.Before(ctx)
	if seller {
		at := time.Date(2025, 1, 16, 0, 0, 0, 0, time.UTC)
		window := analytics.Period{From: at, To: at.Add(time.Millisecond)}
		if !before.Known || before.Gaps != 1 || before.Conflicts != 0 || before.Covers(org, window) {
			t.Fatal("seller contradiction must be a local gap")
		}
		fmt.Println("DELIVER")
		var signal string
		if _, err := fmt.Scanln(&signal); err != nil || signal != "DONE" || monitor.Unchanged(ctx, before) {
			t.Fatal("same sale did not trigger a retry")
		}
		s, current, err := monitor.RetrySummary(ctx, before, org, window)
		if err != nil || !current.Known || current.Gaps != 1 || current.Covers(org, window) ||
			!current.Covers(org, january) || s.Won != 1 || s.Participated != 2 {
			t.Fatal("retry certified the seller or lost the scope of the gap")
		}
		return
	}
	s, err := reader.Summary(ctx, org, january, false)
	if err != nil || !before.Covers(org, january) || s.Won != 1 {
		t.Fatal("January not confirmed before delivery")
	}
	fmt.Println("DELIVER")
	var signal string
	if _, err := fmt.Scanln(&signal); err != nil || signal != "DONE" || monitor.Unchanged(ctx, before) {
		t.Fatal("new delivery was not detected")
	}
	updated, check, err := monitor.RetrySummary(ctx, before, org, january)
	if err != nil {
		t.Fatalf("retry failed (%T %s)", err, regexp.MustCompile(`code: \d+`).FindString(err.Error()))
	}
	if !check.Covers(org, january) || check.Gaps == 0 ||
		check.Covers(org, analytics.Period{From: edge, To: edge.Add(time.Millisecond)}) ||
		updated.Won != 1 || updated.Participated != 1 {
		t.Fatalf("inconsistent retry: known=%t gaps=%d won=%d participated=%d", check.Known, check.Gaps, updated.Won, updated.Participated)
	}
	var readers sync.WaitGroup
	for i := 0; i < 8; i++ {
		readers.Add(1)
		go func() {
			defer readers.Done()
			if !monitor.Before(ctx).Covers(org, january) {
				t.Error("concurrent read lost January proof")
			}
		}()
	}
	readers.Wait()
}

func TestSellerProof(t *testing.T) {
	from := time.Date(2025, 1, 16, 0, 0, 0, 0, time.UTC)
	window := analytics.Period{From: from, To: from.Add(time.Millisecond)}
	for _, tc := range []struct {
		proof []string
		want  bool
	}{
		{[]string{"seller"}, true},
		{[]string{""}, false},
		{[]string{"seller", ""}, false},
		{[]string{"", "seller"}, false},
	} {
		check := Check{Known: true, Integrity: Integrity{Gaps: 1, sellers: tc.proof}}
		for range tc.proof {
			check.settled = append(check.settled, from.UnixMilli())
		}
		if check.Covers("seller", window) != tc.want || check.Covers("buyer", window) {
			t.Errorf("unexpected exemption for seller proof %q", tc.proof)
		}
	}
}

func TestScopedParticipation(t *testing.T) {
	edge := time.Date(2025, 2, 1, 0, 0, 0, 0, time.UTC)
	january := analytics.Period{From: edge.Add(-time.Millisecond), To: edge}
	february := analytics.Period{From: edge, To: edge.Add(time.Millisecond)}
	affected := Integrity{Gaps: 1, settled: []int64{edge.UnixMilli()}, sellers: []string{"seller"}}
	check := Check{Integrity: affected, Known: true}

	// One cached measurement is shared by concurrent tabs and organizations.
	var readers sync.WaitGroup
	for i := 0; i < 32; i++ {
		readers.Add(1)
		go func() {
			defer readers.Done()
			if !check.Covers("buyer", january) || check.Covers("buyer", february) ||
				!check.Covers("seller", february) ||
				!check.Covers("buyer", analytics.Period{From: edge.Add(time.Nanosecond), To: february.To}) {
				t.Error("settlement boundaries or company scope changed")
			}
		}()
	}
	readers.Wait()
	for _, uncertain := range []Check{
		{},
		{Integrity: Integrity{undated: 1}, Known: true},
		{Integrity: Integrity{Conflicts: 1}, Known: true},
		{Integrity: Integrity{Gaps: 1}, Known: true},
		{Integrity: Integrity{settled: []int64{edge.UnixMilli()}}, Known: true},
		{Integrity: Integrity{settled: make([]int64, 4097), sellers: make([]string, 4097)}, Known: true},
	} {
		if uncertain.Covers("buyer", january) {
			t.Error("unbounded impact must not certify participation")
		}
	}
	if !(Check{Integrity: Integrity{MissingDeadline: 1}, Known: true}).Covers("buyer", january) {
		t.Error("previous deadline affects extensions, not participation")
	}
}
