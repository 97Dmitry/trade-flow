package clickhouse

import (
	"context"
	"errors"
	"math/big"

	"tradeflow.local/analytics/internal/analytics"
)

func selected[T any](expected, actual []T, key func(T) string) []T {
	want := make(map[string]bool, len(expected))
	for _, v := range expected {
		want[key(v)] = true
	}
	out := make([]T, 0, len(want))
	for _, v := range actual {
		if want[key(v)] {
			out = append(out, v)
		}
	}
	return out
}

// Текущая версия лота может уже содержать следующую ставку. Берём именно
// версию снимка. В сверку попадают и старые лоты без журнала событий.
func (r Reader) atSnapshot(ctx context.Context, ref Reference, s *State) error {
	s.Bids = selected(ref.Bids, s.Bids, func(v Bid) string { return v.ID })
	s.Deals = selected(ref.Deals, s.Deals, func(v Deal) string { return v.ID })
	// Inspect видит также незавершённые поставки за границей снимка.
	// Конфликты сохраняем, а связи проверяем на выбранных версиях.
	s.Gaps = 0
	counts := make(map[string]uint64)
	for _, bid := range s.Bids {
		counts[bid.AuctionID]++
	}
	sales := make(map[string]Deal, len(s.Deals))
	for _, deal := range s.Deals {
		sales[deal.AuctionID] = deal
	}
	versions := make(map[string]string, len(ref.Lots))
	for _, lot := range ref.Lots {
		versions[lot.ID] = lot.Version
	}

	rows, err := r.DB.Query(ctx, `
		SELECT DISTINCT
			toString(auction_id),
			toString(status),
			toString(aggregate_version),
			JSONExtractString(snapshot_json, 'categoryCode'),
			JSONExtractUInt(snapshot_json, 'bidCount'),
			JSONExtractString(snapshot_json, 'sellerOrgId'),
			JSONExtractString(snapshot_json, 'currentMinor')
		FROM (
			SELECT auction_id, status, aggregate_version, snapshot_json
			FROM events
			WHERE stream = 'auctions'
			UNION ALL
			SELECT auction_id, status, aggregate_version, snapshot_json
			FROM baseline_lots
		)
	`)
	if err != nil {
		return err
	}
	defer rows.Close()
	s.Lots = nil
	for rows.Next() {
		var l Lot
		var count uint64
		var seller, amount string
		if err := rows.Scan(&l.ID, &l.Status, &l.Version, &l.Category, &count, &seller, &amount); err != nil {
			return err
		}
		if versions[l.ID] != l.Version {
			continue
		}
		s.Lots = append(s.Lots, l)
		deal, sold := sales[l.ID]
		if count != counts[l.ID] || sold != (l.Status == "SOLD") || sold && (seller != deal.Seller || amount != deal.Amount) {
			s.Gaps++
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}

	// У закрытия и сделки разные события. Само присутствие обоих ID
	// не доказывает, что они ссылаются на одну ставку.
	missing := make(map[string]bool, len(ref.EventIDs))
	for _, id := range ref.EventIDs {
		missing[id] = true
	}
	if len(missing) != len(ref.EventIDs) {
		return errors.New("DUPLICATE_REFERENCE_EVENT")
	}
	events, err := r.DB.Query(ctx, `
		SELECT DISTINCT
			toString(event_id),
			if(event_type = 'AuctionClosed', toString(auction_id), ''),
			ifNull(toString(winning_bid_id), '')
		FROM events
	`)
	if err != nil {
		return err
	}
	defer events.Close()
	for events.Next() {
		var id, closed, winner string
		if err := events.Scan(&id, &closed, &winner); err != nil {
			return err
		}
		if missing[id] && closed != "" && winner != sales[closed].WinningBidID {
			s.Gaps++
		}
		delete(missing, id)
	}
	s.Gaps += uint64(len(missing))
	return events.Err()
}

func snapshotSummary(s State, org string) (analytics.Summary, error) {
	var result analytics.Summary
	var purchases, sales big.Int
	joined := make(map[string]bool)
	for _, b := range s.Bids {
		if b.Bidder == org {
			joined[b.AuctionID] = true
		}
	}
	for _, d := range s.Deals {
		amount, ok := new(big.Int).SetString(d.Amount, 10)
		if !ok || amount.Sign() < 0 {
			return result, errors.New("INVALID_DEAL_AMOUNT")
		}
		if d.Seller == org {
			result.Sales.Count++
			sales.Add(&sales, amount)
		}
		if d.Buyer == org {
			result.Purchases.Count++
			purchases.Add(&purchases, amount)
		}
		if joined[d.AuctionID] {
			result.Participated++
			delete(joined, d.AuctionID)
		}
	}
	result.Purchases.Sum, result.Sales.Sum = purchases.String(), sales.String()
	result.Won = result.Purchases.Count
	result.Percent = analytics.Percent(result.Won, result.Participated)
	return result, nil
}
