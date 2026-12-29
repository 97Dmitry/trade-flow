// Package ingestion maps validated events to immutable, delivery-independent facts.
package ingestion

import (
	"encoding/json"
	"errors"
	"regexp"
	"strconv"
	"time"

	"tradeflow.local/analytics/internal/contracts"
)

const (
	Auctions    = "tradeflow.auctions.v1"
	Settlements = "tradeflow.settlements.v1"
	Recovery    = ".recovery.analytics"
	MaxEvents   = 5000
	MaxBytes    = 8 << 20
)

var caseID = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

func ValidCaseID(id string) bool {
	return caseID.MatchString(id)
}

type Partition struct {
	Topic  string
	Number int32
}
type Record struct {
	Topic      string
	Partition  int32
	Offset     int64
	Key, Value []byte
}

// Prefix returns the index of the last handled record in each partition.
// Compaction, aborted transactions and control records can leave holes.
func Prefix(records []Record, handled []bool) map[Partition]int {
	last := map[Partition]int{}
	blocked := map[Partition]bool{}
	for i, r := range records {
		p := Partition{r.Topic, r.Partition}
		if !handled[i] {
			blocked[p] = true
		}
		if !blocked[p] {
			last[p] = i
		}
	}
	return last
}

type Fact struct {
	EventID, Type, AuctionID, FactID, Seller, Buyer, Bidder, Winner      string
	Category, Status, Snapshot, Canonical, Stream, Source, Topic, CaseID string
	Version                                                              uint64
	Occurred, At                                                         time.Time
	Previous, Ends                                                       *time.Time
	Ordinal, Amount                                                      *uint64
	Partition                                                            int32
	Offset                                                               int64
}

type Reason string

const (
	InvalidEvent       Reason = "INVALID_EVENT"
	UnsupportedVersion Reason = "UNSUPPORTED_VERSION"
	WrongChannel       Reason = "WRONG_CHANNEL"
)

func (r Reason) Error() string { return string(r) }

var errNotAnalytical = errors.New("NOT_ANALYTICAL")

func Decode(r Record) (Fact, error) {
	e, err := contracts.Decode(r.Value)
	if errors.Is(err, contracts.ErrVersion) {
		return Fact{}, UnsupportedVersion
	}
	if err != nil {
		return Fact{}, InvalidEvent
	}
	f, err := FromEvent(e)
	if err != nil && !errors.Is(err, errNotAnalytical) {
		return Fact{}, InvalidEvent
	}
	if err != nil || string(r.Key) != e.AuctionID || r.Topic != "tradeflow."+f.Stream+".v1" {
		return Fact{}, WrongChannel
	}
	f.Source, f.Topic, f.Partition, f.Offset = "kafka", r.Topic, r.Partition, r.Offset
	return f, nil
}

func FromEvent(e contracts.Event) (Fact, error) {
	d := e.Data
	t, err := time.Parse(time.RFC3339Nano, e.OccurredAt)
	if err != nil {
		return Fact{}, err
	}
	f := Fact{EventID: e.EventID, Type: e.EventType, AuctionID: e.AuctionID, FactID: e.AuctionID, Version: uint64(e.Version),
		Occurred: t, At: t, Source: "archive", Partition: -1, Offset: -1, Snapshot: "{}", Stream: "auctions"}
	if d.Snapshot != nil {
		s := d.Snapshot
		f.Seller, f.Category, f.Status = s.SellerOrgID, s.CategoryCode, s.Status
		state, err := json.Marshal(s)
		if err != nil {
			return Fact{}, err
		}
		f.Snapshot = string(state)
		end, err := time.Parse(time.RFC3339Nano, s.EndsAt)
		if err != nil {
			return Fact{}, err
		}
		f.Ends = &end
	}
	if d.WinningBidID != nil {
		f.Winner = *d.WinningBidID
	}
	switch f.Type {
	case "DealSettled":
		f.Stream, f.FactID, f.Seller, f.Buyer = "settlements", d.DealID, d.SellerOrgID, d.BuyerOrgID
	case "BidAccepted":
		f.FactID, f.Bidder = d.BidID, d.BidderOrgID
		n := uint64(d.Ordinal)
		f.Ordinal = &n
		prev, err := time.Parse(time.RFC3339Nano, d.PreviousEndsAt)
		if err != nil {
			return Fact{}, err
		}
		f.Previous = &prev
	case "AuctionPublished", "AuctionCancelled", "AuctionClosed":
	default:
		return Fact{}, errNotAnalytical
	}
	if d.AmountMinor != "" {
		v, err := strconv.ParseUint(d.AmountMinor, 10, 64)
		if err != nil || v > 100000000000000 || v == 0 {
			return Fact{}, contracts.ErrInvalid
		}
		f.Amount = &v
	}
	// The schema fixes fact time to occurredAt for both bids and sales.
	e.EventID = ""
	canonical, err := json.Marshal(e)
	f.Canonical = string(canonical)
	return f, err
}
