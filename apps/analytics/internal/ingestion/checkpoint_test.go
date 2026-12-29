package ingestion

import (
	"bytes"
	"os"
	"testing"
)

func TestIncidentReason(t *testing.T) {
	body, err := os.ReadFile("../../../../libs/contracts/events/v1/examples/valid.json")
	if err != nil {
		t.Fatal(err)
	}
	const auctionID = "96d0bb82-b07d-49d4-ae45-ec94eef1475c"
	for _, tc := range []struct {
		name, topic, key string
		body             []byte
		want             string
	}{
		{"valid", Auctions, auctionID, body, ""},
		{"key", Auctions, "other", body, "WRONG_CHANNEL"},
		{"stream", Settlements, auctionID, body, "WRONG_CHANNEL"},
		{"version", Auctions, auctionID, bytes.Replace(body, []byte(`"schemaVersion": 1`), []byte(`"schemaVersion": 88`), 1), "UNSUPPORTED_VERSION"},
		{"truncated", Auctions, auctionID, body[:10], "INVALID_EVENT"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := Decode(Record{Topic: tc.topic, Key: []byte(tc.key), Value: tc.body})
			if err == nil && tc.want != "" || err != nil && err.Error() != tc.want {
				t.Fatalf("got %v, want %s", err, tc.want)
			}
		})
	}
}

func TestPrefix(t *testing.T) {
	// AN-02: offsets may be sparse. An unhandled record ends the prefix.
	rows := []Record{
		{Topic: "a", Partition: 1, Offset: 7}, {Topic: "a", Partition: 2, Offset: 8},
		{Topic: "a", Partition: 1, Offset: 15}, {Topic: "a", Partition: 1, Offset: 19},
		{Topic: "a", Partition: 2, Offset: 23},
	}
	last := Prefix(rows, []bool{true, true, false, true, true})
	if len(last) != 2 || last[Partition{"a", 1}] != 0 || last[Partition{"a", 2}] != 4 {
		t.Fatal(last)
	}
}

func TestDecode(t *testing.T) {
	v, err := os.ReadFile("../../../../libs/contracts/events/v1/examples/valid.json")
	if err != nil {
		t.Fatal(err)
	}
	r := Record{Topic: Auctions, Key: []byte("96d0bb82-b07d-49d4-ae45-ec94eef1475c"), Value: v}
	f, err := Decode(r)
	if err != nil || f.FactID != "10e9132d-f31d-4324-811c-6a86ddd2d4a0" || *f.Amount != 10500000 || f.Source != "kafka" {
		t.Fatal(f, err)
	}
	r.Topic = Settlements
	if _, err = Decode(r); err == nil {
		t.Fatal("wrong topic")
	}
	r.Topic = Auctions
	r.Key = []byte("other")
	if _, err = Decode(r); err == nil {
		t.Fatal("wrong key")
	}
}
