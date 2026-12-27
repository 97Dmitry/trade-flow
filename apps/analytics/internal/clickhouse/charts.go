package clickhouse

import (
	"context"
	_ "embed"
	"errors"
	"strconv"

	ch "github.com/ClickHouse/clickhouse-go/v2"
	"tradeflow.local/analytics/internal/analytics"
)

var ErrNotParticipant = errors.New("not a participant")
var errLimit = errors.New("report exceeds client limits")

//go:embed queries/turnover.sql
var turnoverSQL string

//go:embed queries/activity.sql
var activitySQL string

//go:embed queries/buyer-hours.sql
var buyerHoursSQL string

//go:embed queries/seller-distribution.sql
var sellerDistributionSQL string

//go:embed queries/history-access.sql
var historyAccessSQL string

//go:embed queries/history.sql
var historySQL string

func (r Reader) Turnover(ctx context.Context, org string, p analytics.Period, side, bucket, group string) (analytics.Turnover, error) {
	t := analytics.Turnover{Items: []analytics.Bucket{}}
	ctx = Params(ctx, ch.Parameters{
		"org":    org,
		"start":  millis(p.From),
		"end":    millis(p.To),
		"side":   side,
		"bucket": bucket,
		"group":  group,
	})

	rows, err := r.DB.Query(ctx, turnoverSQL)
	if err != nil {
		return t, err
	}
	defer rows.Close()

	for rows.Next() {
		var item analytics.Bucket
		if err = rows.Scan(&item.Date, &item.Category, &item.Count, &item.Sum); err != nil {
			return t, err
		}
		if item.Count > analytics.MaxCount || len(t.Items) >= 10000 {
			return t, errLimit
		}
		t.Items = append(t.Items, item)
	}

	return t, rows.Err()
}

func (r Reader) Activity(ctx context.Context, org string, p analytics.Period) (analytics.Activity, error) {
	var a analytics.Activity
	a.Buyer.Hours = []analytics.Hour{}
	s := &a.Seller
	s.Distribution = []analytics.Frequency{}
	ctx = report(ctx, org, p)

	// All distinct counts use company or lot IDs, never per-hour sums.
	err := r.DB.QueryRow(ctx, activitySQL).
		Scan(&a.Buyer.Lots, &s.Bids, &s.Lots, &s.Participants, &s.ExtendedLots, &s.Near, &s.Known)
	if err != nil {
		return a, err
	}
	if max(a.Buyer.Lots, s.Bids) > analytics.MaxCount {
		return a, errLimit
	}

	s.Missing = s.Bids - s.Known
	s.Percent = analytics.Percent(s.Near, s.Known)

	rows, err := r.DB.Query(ctx, buyerHoursSQL)
	if err != nil {
		return a, err
	}
	defer rows.Close()

	for rows.Next() {
		var h analytics.Hour
		if err = rows.Scan(&h.Day, &h.Hour, &h.Bids, &h.Lots); err != nil {
			return a, err
		}
		if h.Bids > analytics.MaxCount {
			return a, errLimit
		}
		a.Buyer.Hours = append(a.Buyer.Hours, h)
	}
	if err = rows.Err(); err != nil {
		return a, err
	}

	freq, err := r.DB.Query(ctx, sellerDistributionSQL)
	if err != nil {
		return a, err
	}
	defer freq.Close()

	for freq.Next() {
		var item analytics.Frequency
		if err = freq.Scan(&item.Bids, &item.Lots); err != nil {
			return a, err
		}
		if len(s.Distribution) >= 10000 || max(item.Bids, item.Lots) > analytics.MaxCount {
			return a, errLimit
		}
		s.Distribution = append(s.Distribution, item)
	}

	return a, freq.Err()
}

func (r Reader) History(ctx context.Context, org, id string, cursor, limit uint64) (analytics.History, error) {
	h := analytics.History{Items: []analytics.Price{}}
	ctx = Params(ctx, ch.Parameters{
		"org":    org,
		"id":     id,
		"cursor": strconv.FormatUint(cursor, 10),
		"limit":  strconv.FormatUint(limit+1, 10),
	})

	var allowed uint8
	err := r.DB.QueryRow(ctx, historyAccessSQL).Scan(&allowed)
	if err != nil {
		return h, err
	}
	if allowed != 1 {
		return h, ErrNotParticipant
	}

	rows, err := r.DB.Query(ctx, historySQL)
	if err != nil {
		return h, err
	}
	defer rows.Close()

	for rows.Next() {
		if uint64(len(h.Items)) == limit {
			last := strconv.FormatUint(h.Items[len(h.Items)-1].Ordinal, 10)
			h.NextCursor = &last
			break
		}

		var item analytics.Price
		if err = rows.Scan(&item.Ordinal, &item.Amount, &item.At, &item.EndsAt); err != nil {
			return h, err
		}
		if item.Ordinal > analytics.MaxCount {
			return h, errLimit
		}
		item.At = item.At.UTC()
		item.EndsAt = item.EndsAt.UTC()
		h.Items = append(h.Items, item)
	}

	return h, rows.Err()
}
