package clickhouse

import (
	"context"
	"encoding/json"
	"errors"
	"math/big"
	"reflect"
	"slices"
	"strconv"
	"time"

	"tradeflow.local/analytics/internal/analytics"
	"tradeflow.local/analytics/internal/contracts"
	"tradeflow.local/analytics/internal/ingestion"
)

type Reconciliation struct {
	Counts map[string]int `json:"counts"`
	Proof  Proof          `json:"proof"`
}

type Proof struct {
	Version    int               `json:"version"`
	Observed   int               `json:"observed"`
	Additional []contracts.Event `json:"additional"`
	Recovered  int               `json:"recovered"`
	Deliveries []Delivery        `json:"deliveries"`
}

type Delivery struct {
	EventID   string `json:"eventId"`
	CaseID    string `json:"caseId"`
	Topic     string `json:"topic"`
	Partition int32  `json:"partition"`
	Offset    int64  `json:"offset,string"`
}

var ErrSource = errors.New("ANALYTICS_UNPROVEN_SOURCE")

func (d Delivery) recovery(kind, stream string) (bool, error) {
	if kind == "archive" && d.Topic == "" && d.Partition == -1 && d.Offset == -1 && d.CaseID == "" {
		return false, nil
	}
	if kind != "kafka" || d.Partition < 0 || d.Offset < 0 || (stream != "auctions" && stream != "settlements") {
		return false, ErrSource
	}
	topic := "tradeflow." + stream + ".v1"
	if d.Topic == topic && d.CaseID == "" {
		return false, nil
	}
	// Пустая ссылка возможна до 0003. Однозначность доказывает оператор.
	if d.Topic == topic+ingestion.Recovery && (d.CaseID == "" || ingestion.ValidCaseID(d.CaseID)) {
		return true, nil
	}
	return false, ErrSource
}

func optionalMillis(t *time.Time) string {
	if t == nil {
		return ""
	}
	return strconv.FormatInt(t.UnixMilli(), 10)
}

func unsigned(n *uint64) string {
	if n == nil {
		return ""
	}
	return strconv.FormatUint(*n, 10)
}

// Проверяем и сериализованное событие, и все столбцы, из которых читают
// представления. Повтор с тем же ID не может скрыть подмену одного столбца.
func verifiedFact(id, canonical string, fields []string) (contracts.Event, ingestion.Fact, error) {
	var e contracts.Event
	var f ingestion.Fact
	if err := json.Unmarshal([]byte(canonical), &e); err != nil || e.EventID != "" || e.SchemaVersion != 1 {
		return e, f, errors.New("INVALID_CANONICAL_EVENT")
	}
	e.EventID = id
	version, err := strconv.ParseInt(e.AggregateVersion, 10, 64)
	if err != nil || version < 1 {
		return e, f, errors.New("INVALID_VERSION")
	}
	e.Version = version
	f, err = ingestion.FromEvent(e)
	e.Version = 0
	if err != nil || f.Canonical != canonical || !slices.Equal(fields, []string{
		f.Type, "1", f.AuctionID, e.AggregateVersion, optionalMillis(&f.Occurred), optionalMillis(&f.At),
		f.FactID, f.Seller, f.Buyer, f.Bidder, f.Winner, unsigned(f.Ordinal), unsigned(f.Amount),
		f.Category, f.Status, optionalMillis(f.Previous), optionalMillis(f.Ends), f.Snapshot, f.Stream,
	}) {
		return e, f, errors.New("INCONSISTENT_EVENT")
	}
	return e, f, nil
}

func (s *State) add(f ingestion.Fact, version string) {
	if f.Stream == "auctions" && strconv.FormatUint(f.Version, 10) == version {
		s.Lots = append(s.Lots, Lot{ID: f.AuctionID, Status: f.Status, Version: version, Category: f.Category})
	}
	switch f.Type {
	case "BidAccepted":
		s.Bids = append(s.Bids, Bid{
			ID: f.FactID, AuctionID: f.AuctionID, Bidder: f.Bidder, Amount: unsigned(f.Amount),
			Seller: f.Seller, Ordinal: unsigned(f.Ordinal), AcceptedAt: optionalMillis(&f.At),
			PreviousEndsAt: optionalMillis(f.Previous), EndsAt: optionalMillis(f.Ends), Category: f.Category,
		})
	case "DealSettled":
		s.Deals = append(s.Deals, Deal{
			ID: f.FactID, AuctionID: f.AuctionID, WinningBidID: f.Winner, Seller: f.Seller,
			Buyer: f.Buyer, Amount: unsigned(f.Amount), SettledAt: optionalMillis(&f.At),
		})
	}
}

func (p *Proof) include(s *State, required map[string]contracts.Event, e contracts.Event, f ingestion.Fact, version string) {
	expected, ok := required[e.EventID]
	if !ok {
		p.Additional = append(p.Additional, e)
		return
	}
	delete(required, e.EventID)
	if !reflect.DeepEqual(e, expected) {
		s.Gaps++
	}
	s.add(f, version)
}

// Один SELECT фиксирует набор частей MergeTree. Разделяем записи на снимок
// и дополнения только после проверки всех полей и происхождения каждой строки.
func (r Reader) atSnapshot(ctx context.Context, ref Reference) (State, Proof, error) {
	var s State
	proof := Proof{Version: 2, Additional: []contracts.Event{}, Deliveries: []Delivery{}}
	required := make(map[string]contracts.Event, len(ref.Events))
	for _, e := range ref.Events {
		required[e.EventID] = e
	}
	journal := make(map[string]bool, len(ref.EventIDs))
	for _, id := range ref.EventIDs {
		if _, ok := required[id]; !ok || journal[id] {
			return s, proof, errors.New("INVALID_REFERENCE_EVENT")
		}
		journal[id] = true
	}
	if len(required) != len(ref.Events) {
		return s, proof, errors.New("DUPLICATE_REFERENCE_EVENT")
	}
	versions := make(map[string]string, len(ref.Lots))
	for _, lot := range ref.Lots {
		versions[lot.ID] = lot.Version
	}
	rows, err := r.DB.Query(ctx, `
		SELECT
			toString(event_id),
			canonical_data,
			[
				toString(event_type), toString(schema_version), toString(auction_id),
				toString(aggregate_version), toString(toUnixTimestamp64Milli(occurred_at)),
				toString(toUnixTimestamp64Milli(fact_at)), toString(fact_id), toString(seller_org_id),
				ifNull(toString(buyer_org_id), ''), ifNull(toString(bidder_org_id), ''),
				ifNull(toString(winning_bid_id), ''), ifNull(toString(ordinal), ''),
				ifNull(toString(amount_minor), ''), toString(category_code), toString(status),
				ifNull(toString(toUnixTimestamp64Milli(previous_ends_at)), ''),
				ifNull(toString(toUnixTimestamp64Milli(ends_at)), ''), snapshot_json, toString(stream)
			],
			toString(source_kind), toString(source_topic), source_partition, source_offset, recovery_case
		FROM events
	`)
	if err != nil {
		return s, proof, err
	}
	defer rows.Close()
	seen := make(map[string]string, len(required))
	remaining := 32 << 20
	for rows.Next() {
		var kind, canonical string
		var fields []string
		var d Delivery
		if err := rows.Scan(&d.EventID, &canonical, &fields, &kind, &d.Topic, &d.Partition, &d.Offset, &d.CaseID); err != nil {
			return s, proof, err
		}
		if len(canonical) > 1<<20 {
			return s, proof, ErrSource
		}
		id := d.EventID
		e, f, err := verifiedFact(id, canonical, fields)
		if err != nil {
			return s, proof, ErrSource
		}
		fixed, err := d.recovery(kind, f.Stream)
		if err != nil {
			return s, proof, err
		}
		if fixed {
			remaining -= 256
			if remaining < 0 {
				return s, proof, errors.New("ANALYTICS_PROTOCOL")
			}
			proof.Deliveries = append(proof.Deliveries, d)
			proof.Recovered++
		}
		if previous, ok := seen[id]; ok {
			if previous != canonical {
				s.Conflicts++
			}
			continue
		}
		remaining -= len(id) + len(canonical)
		if remaining < 0 {
			return s, proof, errors.New("ANALYTICS_PROTOCOL")
		}
		seen[id] = canonical
		proof.include(&s, required, e, f, versions[f.AuctionID])
	}
	s.Gaps += uint64(len(required))
	proof.Observed = len(seen)
	return s, proof, rows.Err()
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
