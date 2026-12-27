package clickhouse

import (
	"encoding/json"
	"strings"
	"testing"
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
	older := Deal{ID: "d1", AuctionID: "a", Buyer: "x", Amount: "9007199254740993"}
	newer := Deal{ID: "d2", AuctionID: "b", Buyer: "x", Amount: "9007199254740993"}
	rows := selected([]Deal{older}, []Deal{older, newer}, func(d Deal) string { return d.ID })
	summary, err := snapshotSummary(State{Bids: []Bid{{Bidder: "x", AuctionID: "a"}, {Bidder: "x", AuctionID: "a"}, {Bidder: "x", AuctionID: "b"}}, Deals: rows}, "x")
	if err != nil || summary.Participated != 1 || summary.Purchases.Sum != older.Amount || summary.Won != 1 || *summary.Percent != 100 {
		t.Fatalf("wrong snapshot: %+v, %v", summary, err)
	}
}
