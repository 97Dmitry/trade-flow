package clickhouse

import (
	"context"
	"encoding/json"
	"errors"
	"strconv"
	"time"

	"tradeflow.local/analytics/internal/contracts"
	"tradeflow.local/analytics/internal/ingestion"
)

type Baseline struct {
	AuctionID   string             `json:"auctionId"`
	Version     string             `json:"version"`
	Snapshot    contracts.Snapshot `json:"snapshot"`
	Unavailable []string           `json:"unavailable"`
	Bids        []struct {
		BidID, BidderOrgID, AmountMinor, AcceptedAt, EndsAt string
		PreviousEndsAt                                      *string
		Ordinal                                             uint64
	} `json:"bids"`
	Deals []contracts.Data `json:"deals"`
}
type Part struct {
	Events   []json.RawMessage `json:"events"`
	Baseline []Baseline        `json:"baseline"`
}

func (w Writer) Import(ctx context.Context, part Part) error {
	var facts []ingestion.Fact
	size := 0
	for _, raw := range part.Events {
		e, err := contracts.Decode(raw)
		if err != nil {
			return err
		}
		f, err := ingestion.FromEvent(e)
		if err != nil {
			return err
		}
		if size+len(raw) > ingestion.MaxBytes || len(facts) == ingestion.MaxEvents {
			if err = w.Insert(ctx, facts); err != nil {
				return err
			}
			facts = nil
			size = 0
		}
		facts = append(facts, f)
		size += len(raw)
	}
	if err := w.Insert(ctx, facts); err != nil {
		return err
	}
	if len(part.Baseline) == 0 {
		return nil
	}
	lots, err := w.DB.PrepareBatch(ctx, "INSERT INTO baseline_lots")
	if err != nil {
		return err
	}
	defer lots.Close()
	bids, err := w.DB.PrepareBatch(ctx, "INSERT INTO baseline_bids")
	if err != nil {
		return err
	}
	defer bids.Close()
	deals, err := w.DB.PrepareBatch(ctx, "INSERT INTO baseline_deals")
	if err != nil {
		return err
	}
	defer deals.Close()
	for _, lot := range part.Baseline {
		version, err := strconv.ParseUint(lot.Version, 10, 63)
		if err != nil || version == 0 || lot.Snapshot.BidCount != len(lot.Bids) {
			return errors.New("invalid baseline version or count")
		}
		state, err := json.Marshal(lot.Snapshot)
		if err != nil {
			return err
		}
		if err = lots.Append(lot.AuctionID, version, lot.Snapshot.Status, string(state), lot.Unavailable); err != nil {
			return err
		}
		for i, b := range lot.Bids {
			amount, err := strconv.ParseUint(b.AmountMinor, 10, 64)
			if err != nil || amount == 0 || amount > 100000000000000 || b.Ordinal != uint64(i+1) {
				return contracts.ErrInvalid
			}
			at, err := time.Parse(time.RFC3339Nano, b.AcceptedAt)
			if err != nil {
				return err
			}
			end, err := time.Parse(time.RFC3339Nano, b.EndsAt)
			if err != nil || !end.After(at) {
				return contracts.ErrInvalid
			}
			var prev *time.Time
			if b.PreviousEndsAt != nil {
				p, err := time.Parse(time.RFC3339Nano, *b.PreviousEndsAt)
				if err != nil || !p.After(at) || p.After(end) {
					return contracts.ErrInvalid
				}
				prev = &p
			}
			if err = bids.Append(b.BidID, lot.AuctionID, lot.Snapshot.SellerOrgID, b.BidderOrgID, b.Ordinal, amount, at, prev, end, lot.Snapshot.CategoryCode); err != nil {
				return err
			}
		}
		for _, d := range lot.Deals {
			amount, err := strconv.ParseUint(d.AmountMinor, 10, 64)
			if err != nil || amount == 0 || amount > 100000000000000 || d.WinningBidID == nil || d.SellerOrgID != lot.Snapshot.SellerOrgID {
				return contracts.ErrInvalid
			}
			at, err := time.Parse(time.RFC3339Nano, d.SettledAt)
			if err != nil {
				return err
			}
			if err = deals.Append(d.DealID, lot.AuctionID, d.SellerOrgID, d.BuyerOrgID, *d.WinningBidID, amount, at); err != nil {
				return err
			}
		}
	}
	if err = bids.Send(); err != nil {
		return err
	}
	if err = deals.Send(); err != nil {
		return err
	}
	return lots.Send()
}
