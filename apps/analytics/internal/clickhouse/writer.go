package clickhouse

import (
	"context"

	ch "github.com/ClickHouse/clickhouse-go/v2"
	"tradeflow.local/analytics/internal/ingestion"
)

type Writer struct{ DB ch.Conn }

func optional(s string) any {
	if s == "" {
		return nil
	}
	return s
}

func (w Writer) Insert(ctx context.Context, facts []ingestion.Fact) error {
	if len(facts) == 0 {
		return nil
	}

	b, err := w.DB.PrepareBatch(ctx, `
		INSERT INTO events (
			event_id,
			event_type,
			schema_version,
			auction_id,
			aggregate_version,
			occurred_at,
			fact_at,
			fact_id,
			seller_org_id,
			buyer_org_id,
			bidder_org_id,
			winning_bid_id,
			ordinal,
			amount_minor,
			category_code,
			status,
			previous_ends_at,
			ends_at,
			snapshot_json,
			canonical_data,
			stream,
			source_kind,
			source_topic,
			source_partition,
			source_offset,
			recovery_case
		)
	`)
	if err != nil {
		return err
	}
	defer b.Close()

	for _, f := range facts {
		if err = b.Append(
			f.EventID, f.Type, uint16(1), f.AuctionID, f.Version, f.Occurred, f.At, f.FactID,
			f.Seller, optional(f.Buyer), optional(f.Bidder), optional(f.Winner), f.Ordinal, f.Amount,
			f.Category, f.Status, f.Previous, f.Ends, f.Snapshot, f.Canonical,
			f.Stream, f.Source, f.Topic, f.Partition, f.Offset, f.CaseID,
		); err != nil {
			return err
		}
	}

	return b.Send()
}
