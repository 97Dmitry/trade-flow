package clickhouse

import (
	"encoding/json"
	"strings"
	"testing"

	"tradeflow.local/analytics/internal/contracts"
	"tradeflow.local/analytics/internal/ingestion"
)

func TestSnapshotReference(t *testing.T) {
	var ref Reference
	d := json.NewDecoder(strings.NewReader(`{"eventIds":["e1"],"live":true}`))
	d.DisallowUnknownFields()
	if err := d.Decode(&ref); err != nil {
		t.Fatal(err)
	}
	if !ref.Live || len(ref.EventIDs) != 1 || ref.EventIDs[0] != "e1" {
		t.Fatal("lost event boundary")
	}
}

func TestConcurrentSettlementOutsideSnapshot(t *testing.T) {
	older := contracts.Event{EventID: "d1", AuctionID: "a"}
	newer := contracts.Event{EventID: "d2", AuctionID: "b"}
	required := map[string]contracts.Event{"d1": older}
	state := State{Bids: []Bid{{Bidder: "x", AuctionID: "a"}, {Bidder: "x", AuctionID: "a"}, {Bidder: "x", AuctionID: "b"}}}
	var proof Proof
	amount := uint64(9007199254740993)
	for _, e := range []contracts.Event{older, newer} {
		proof.include(&state, required, e, ingestion.Fact{Type: "DealSettled", FactID: e.EventID, AuctionID: e.AuctionID, Buyer: "x", Amount: &amount}, "")
	}
	if len(required) != 0 || len(proof.Additional) != 1 || proof.Additional[0] != newer {
		t.Fatal("additional settlement must be confirmed by the operator")
	}
	summary, err := snapshotSummary(state, "x")
	if err != nil || summary.Participated != 1 || summary.Purchases.Sum != "9007199254740993" || summary.Won != 1 || *summary.Percent != 100 {
		t.Fatalf("wrong snapshot: %+v, %v", summary, err)
	}
}
