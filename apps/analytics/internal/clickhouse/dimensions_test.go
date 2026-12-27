package clickhouse

import (
	"encoding/json"
	"reflect"
	"testing"
)

func TestHistoricalDimensions(t *testing.T) {
	const sale = `{"id":"d","amountMinor":"11000000","settledAt":"1738367999999"}`
	const bid = `{"id":"b","acceptedAt":"1738367900000","previousEndsAt":"1738367930000","endsAt":"1738367960000","ordinal":"1","categoryCode":"tools"}`
	var deal Deal
	var offer Bid
	if err := json.Unmarshal([]byte(sale), &deal); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal([]byte(bid), &offer); err != nil {
		t.Fatal(err)
	}

	var next Deal
	if err := json.Unmarshal([]byte(`{"id":"d","amountMinor":"11000000","settledAt":"1738368000000"}`), &next); err != nil {
		t.Fatal(err)
	}
	if deal == next {
		t.Error("midnight rollover invisible")
	}

	for _, field := range []string{"acceptedAt", "previousEndsAt", "endsAt", "ordinal", "categoryCode"} {
		changed := offer
		if err := json.Unmarshal([]byte(`{"`+field+`":""}`), &changed); err != nil {
			t.Fatal(err)
		}
		if offer == changed {
			t.Errorf("missing %s invisible", field)
		}
	}
}

func TestControlWindows(t *testing.T) {
	bid := Bid{ID: "b", Seller: "s", AuctionID: "a", Category: "tools", AcceptedAt: "1738367900000", PreviousEndsAt: "1738367930000", EndsAt: "1738367960000"}
	next := bid
	next.ID = "c"
	next.PreviousEndsAt = "1738367930001"
	missing := bid
	missing.ID = "m"
	missing.PreviousEndsAt = ""
	s := State{Bids: []Bid{bid, next, missing}, Deals: []Deal{
		{ID: "d", WinningBidID: "b", Amount: "11000000", SettledAt: "1738367999999"},
		{ID: "e", WinningBidID: "c", Amount: "11000000", SettledAt: "1738368000000"},
	}}
	got, err := dimensions(s)
	if err != nil {
		t.Fatal(err)
	}
	want := []Control{
		{ID: "activity:2025-01-31:s", Total: 3, Known: 2, Late: 1, Extended: 1, Sum: "0"},
		{ID: "turnover:2025-01-31:tools", Total: 1, Sum: "11000000"},
		{ID: "turnover:2025-01:tools", Total: 1, Sum: "11000000"},
		{ID: "turnover:2025-02-01:tools", Total: 1, Sum: "11000000"},
		{ID: "turnover:2025-02:tools", Total: 1, Sum: "11000000"},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("UTC controls: %+v", got)
	}
}
