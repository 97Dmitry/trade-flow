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

func (r Reader) Summary(ctx context.Context, org string, p analytics.Period) (analytics.Summary, error) {
	var s analytics.Summary
	err := r.DB.QueryRow(report(ctx, org, p), summarySQL).Scan(
		&s.Purchases.Count, &s.Purchases.Sum,
		&s.Sales.Count, &s.Sales.Sum,
		&s.Participated,
	)
	if err != nil {
		return s, err
	}
	if max(s.Participated, s.Purchases.Count, s.Sales.Count) > analytics.MaxCount {
		return s, errors.New("COUNT_OVERFLOW")
	}

	s.Won = s.Purchases.Count
	s.Percent = analytics.Percent(s.Won, s.Participated)
	return s, nil
}

type Deal struct {
	ID           string `json:"id"`
	AuctionID    string `json:"auctionId"`
	WinningBidID string `json:"winningBidId"`
	Seller       string `json:"sellerOrgId"`
	Buyer        string `json:"buyerOrgId"`
	Amount       string `json:"amountMinor"`
}

type Bid struct {
	ID        string `json:"id"`
	AuctionID string `json:"auctionId"`
	Bidder    string `json:"bidderOrgId"`
	Amount    string `json:"amountMinor"`
}

type Lot struct {
	ID      string `json:"id"`
	Status  string `json:"status"`
	Version string `json:"version"`
}

type State struct {
	Rows      uint64 `json:"rows"`
	Conflicts uint64 `json:"conflicts"`
	Gaps      uint64 `json:"gaps"`
	Bids      []Bid  `json:"bids"`
	Deals     []Deal `json:"deals"`
	Lots      []Lot  `json:"lots"`
}

func (r Reader) Health(ctx context.Context) (uint64, uint64, error) {
	var conflicts, gaps uint64
	err := r.DB.QueryRow(ctx, `
		SELECT
			(SELECT count() FROM event_conflicts)
				+ (SELECT count() FROM bid_groups WHERE NOT valid)
				+ (SELECT count() FROM deal_groups WHERE NOT valid)
				+ (SELECT count() FROM latest_lot_groups WHERE NOT valid),
			(SELECT count() FROM gaps)
	`).Scan(&conflicts, &gaps)

	return conflicts, gaps, err
}

// Inspect is only used by the offline verification utility. It has no HTTP route.
func (r Reader) Inspect(ctx context.Context) (State, error) {
	s := State{Bids: []Bid{}, Deals: []Deal{}, Lots: []Lot{}}
	var err error
	if s.Conflicts, s.Gaps, err = r.Health(ctx); err != nil {
		return s, err
	}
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
					toString(amount_minor)
				FROM canonical_bids
				ORDER BY auction_id, ordinal
			`,
			row: func() []any {
				s.Bids = append(s.Bids, Bid{})
				b := &s.Bids[len(s.Bids)-1]
				return []any{&b.ID, &b.AuctionID, &b.Bidder, &b.Amount}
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
					toString(amount_minor)
				FROM canonical_deals
				ORDER BY deal_id
			`,
			row: func() []any {
				s.Deals = append(s.Deals, Deal{})
				d := &s.Deals[len(s.Deals)-1]
				return []any{&d.ID, &d.AuctionID, &d.WinningBidID, &d.Seller, &d.Buyer, &d.Amount}
			},
		},
		{
			sql: `
				SELECT
					toString(auction_id),
					toString(status),
					toString(aggregate_version)
				FROM latest_lots
				ORDER BY auction_id
			`,
			row: func() []any {
				s.Lots = append(s.Lots, Lot{})
				l := &s.Lots[len(s.Lots)-1]
				return []any{&l.ID, &l.Status, &l.Version}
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
