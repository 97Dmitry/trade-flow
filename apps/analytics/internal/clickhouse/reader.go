package clickhouse

import (
	"context"
	_ "embed"
	"errors"
	"strconv"
	"time"

	ch "github.com/ClickHouse/clickhouse-go/v2"
	"tradeflow.local/analytics/internal/analytics"
)

//go:embed queries/summary.sql
var summarySQL string

type Reader struct{ DB ch.Conn }

func millis(t time.Time) string {
	// All facts have millisecond precision. The lower and exclusive upper
	// bounds therefore both round up to the next representable instant.
	return strconv.FormatInt(t.Add(time.Millisecond-time.Nanosecond).UnixMilli(), 10)
}

func report(ctx context.Context, org string, p analytics.Period) context.Context {
	return Params(ctx, ch.Parameters{"org": org, "start": millis(p.From), "end": millis(p.To)})
}

func (r Reader) Summary(ctx context.Context, org string, p analytics.Period, complete bool) (analytics.Summary, error) {
	return r.summary(ctx, org, p, complete, nil)
}

func (r Reader) summary(ctx context.Context, org string, p analytics.Period, complete bool, health *Integrity) (analytics.Summary, error) {
	var s analytics.Summary
	fields := []any{
		&s.Purchases.Count, &s.Purchases.Sum,
		&s.Sales.Count, &s.Sales.Sum,
		&s.Participated,
	}
	query := summarySQL
	if health != nil {
		query = "SELECT report.*, health.* FROM (" + summarySQL + ") AS report CROSS JOIN (" + integritySQL +
			") AS health SETTINGS enable_shared_storage_snapshot_in_query=1"
		fields = append(fields, health.fields()...)
	}
	err := r.DB.QueryRow(report(ctx, org, p), query).Scan(fields...)
	if err != nil {
		return s, err
	}
	if max(s.Participated, s.Purchases.Count, s.Sales.Count) > analytics.MaxCount {
		return s, errors.New("COUNT_OVERFLOW")
	}

	s.Won = s.Purchases.Count
	if complete {
		s.Percent = analytics.Percent(s.Won, s.Participated)
	}
	return s, nil
}

type Deal struct {
	ID           string `json:"id"`
	AuctionID    string `json:"auctionId"`
	WinningBidID string `json:"winningBidId"`
	Seller       string `json:"sellerOrgId"`
	Buyer        string `json:"buyerOrgId"`
	Amount       string `json:"amountMinor"`
	SettledAt    string `json:"settledAt"`
}

type Bid struct {
	ID             string `json:"id"`
	AuctionID      string `json:"auctionId"`
	Bidder         string `json:"bidderOrgId"`
	Amount         string `json:"amountMinor"`
	Seller         string `json:"sellerOrgId"`
	Ordinal        string `json:"ordinal"`
	AcceptedAt     string `json:"acceptedAt"`
	PreviousEndsAt string `json:"previousEndsAt"`
	EndsAt         string `json:"endsAt"`
	Category       string `json:"categoryCode"`
}

type Lot struct {
	ID       string `json:"id"`
	Status   string `json:"status"`
	Version  string `json:"version"`
	Category string `json:"categoryCode"`
}

type State struct {
	Rows      uint64 `json:"rows"`
	Conflicts uint64 `json:"conflicts"`
	Gaps      uint64 `json:"gaps"`
	Bids      []Bid  `json:"bids"`
	Deals     []Deal `json:"deals"`
	Lots      []Lot  `json:"lots"`
}

// Inspect is only used by the offline verification utility. It has no HTTP route.
func (r Reader) Inspect(ctx context.Context) (State, error) {
	s := State{Bids: []Bid{}, Deals: []Deal{}, Lots: []Lot{}}
	health, err := r.Health(ctx)
	if err != nil {
		return s, err
	}
	s.Conflicts, s.Gaps = health.Conflicts, health.Gaps
	if err = r.DB.QueryRow(ctx, "SELECT count() FROM events").Scan(&s.Rows); err != nil {
		return s, err
	}

	queries := []struct {
		sql string
		row func() []any
	}{
		{
			sql: `
				SELECT
					toString(bid_id),
					toString(auction_id),
					toString(bidder_org_id),
					toString(amount_minor),
					toString(seller_org_id),
					toString(ordinal),
					toString(toUnixTimestamp64Milli(accepted_at)),
					ifNull(toString(toUnixTimestamp64Milli(previous_ends_at)), ''),
					toString(toUnixTimestamp64Milli(ends_at)),
					category_code
				FROM canonical_bids
				ORDER BY auction_id, ordinal
			`,
			row: func() []any {
				s.Bids = append(s.Bids, Bid{})
				b := &s.Bids[len(s.Bids)-1]
				return []any{&b.ID, &b.AuctionID, &b.Bidder, &b.Amount, &b.Seller, &b.Ordinal, &b.AcceptedAt, &b.PreviousEndsAt, &b.EndsAt, &b.Category}
			},
		},
		{
			sql: `
				SELECT
					toString(deal_id),
					toString(auction_id),
					toString(winning_bid_id),
					toString(seller_org_id),
					toString(buyer_org_id),
					toString(amount_minor),
					toString(toUnixTimestamp64Milli(settled_at))
				FROM canonical_deals
				ORDER BY deal_id
			`,
			row: func() []any {
				s.Deals = append(s.Deals, Deal{})
				d := &s.Deals[len(s.Deals)-1]
				return []any{&d.ID, &d.AuctionID, &d.WinningBidID, &d.Seller, &d.Buyer, &d.Amount, &d.SettledAt}
			},
		},
		{
			sql: `
				SELECT
					toString(auction_id),
					toString(status),
					toString(aggregate_version),
					JSONExtractString(snapshot_json, 'categoryCode')
				FROM latest_lots
				ORDER BY auction_id
			`,
			row: func() []any {
				s.Lots = append(s.Lots, Lot{})
				l := &s.Lots[len(s.Lots)-1]
				return []any{&l.ID, &l.Status, &l.Version, &l.Category}
			},
		},
	}

	for _, q := range queries {
		rows, err := r.DB.Query(ctx, q.sql)
		if err != nil {
			return s, err
		}
		for rows.Next() {
			if err = rows.Scan(q.row()...); err != nil {
				rows.Close()
				return s, err
			}
		}
		rows.Close()
		if err = rows.Err(); err != nil {
			return s, err
		}
	}

	return s, nil
}
