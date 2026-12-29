// Package contracts validates the wire format before constructing a projection.
package contracts

import (
	"bytes"
	_ "embed"
	"encoding/json"
	"errors"
	"io"
	"strconv"
	"sync"

	"github.com/santhosh-tekuri/jsonschema/v6"
)

//go:embed schema.generated.json
var wire []byte

var ErrInvalid = errors.New("INVALID_EVENT")
var ErrVersion = errors.New("UNSUPPORTED_VERSION")

type Event struct {
	EventID          string `json:"eventId"`
	EventType        string `json:"eventType"`
	SchemaVersion    int    `json:"schemaVersion"`
	AuctionID        string `json:"auctionId"`
	AggregateVersion string `json:"aggregateVersion"`
	OccurredAt       string `json:"occurredAt"`
	Version          int64  `json:"-"`
	Data             Data   `json:"data"`
}
type Data struct {
	Snapshot       *Snapshot `json:"snapshot"`
	BidID          string    `json:"bidId"`
	Ordinal        int       `json:"ordinal"`
	BidderOrgID    string    `json:"bidderOrgId"`
	AmountMinor    string    `json:"amountMinor"`
	AcceptedAt     string    `json:"acceptedAt"`
	PreviousEndsAt string    `json:"previousEndsAt"`
	ClosedAt       string    `json:"closedAt"`
	WinningBidID   *string   `json:"winningBidId"`
	DealID         string    `json:"dealId"`
	SellerOrgID    string    `json:"sellerOrgId"`
	BuyerOrgID     string    `json:"buyerOrgId"`
	SettledAt      string    `json:"settledAt"`
	RecordedAt     string    `json:"recordedAt"`
	Document       *Snapshot `json:"document"`
}
type Snapshot struct {
	SellerOrgID  string  `json:"sellerOrgId"`
	CategoryCode string  `json:"categoryCode"`
	City         string  `json:"city"`
	StartsAt     string  `json:"startsAt"`
	EndsAt       string  `json:"endsAt"`
	Status       string  `json:"status"`
	StartMinor   string  `json:"startMinor"`
	CurrentMinor *string `json:"currentMinor"`
	BidCount     int     `json:"bidCount"`
}

type object = map[string]any
type validator struct {
	schema                   *jsonschema.Schema
	envelope, data, snapshot object
}

// Compile each alternative separately; the type is a discriminator. Only fields
// described by v1 can be forwarded. Public search documents stay strict.
var schemas = sync.OnceValue(func() map[string]validator {
	var root object
	if err := json.Unmarshal(wire, &root); err != nil {
		panic(err)
	}
	defs := root["definitions"].(object)
	snapshot := defs["snapshot"].(object)["properties"].(object)
	result := make(map[string]validator)
	for _, v := range root["oneOf"].([]any) {
		variant := v.(object)
		variant["definitions"] = defs
		variant["$schema"] = root["$schema"]
		compiler := jsonschema.NewCompiler()
		compiler.AssertFormat()
		const name = "urn:tradeflow:v1"
		if err := compiler.AddResource(name, variant); err != nil {
			panic(err)
		}
		schema, err := compiler.Compile(name)
		if err != nil {
			panic(err)
		}
		properties := variant["properties"].(object)
		data, _ := properties["data"].(object)["properties"].(object)
		result[variant["title"].(string)] = validator{schema, properties, data, snapshot}
	}
	return result
})

func project(input, fields object) {
	for k := range input {
		if _, ok := fields[k]; !ok {
			delete(input, k)
		}
	}
}

func Decode(raw []byte) (Event, error) {
	var obj object
	d := json.NewDecoder(bytes.NewReader(raw))
	d.UseNumber()
	if d.Decode(&obj) != nil || d.Decode(new(any)) != io.EOF {
		return Event{}, ErrInvalid
	}
	kind, _ := obj["eventType"].(string)
	rule, ok := schemas()[kind]
	if !ok {
		return Event{}, ErrInvalid
	}
	if version, ok := obj["schemaVersion"].(json.Number); ok {
		if n, err := version.Int64(); err == nil && n > 1 {
			return Event{}, ErrVersion
		}
	}
	project(obj, rule.envelope)
	if rule.data != nil {
		data, _ := obj["data"].(object)
		project(data, rule.data)
		snapshot, _ := data["snapshot"].(object)
		project(snapshot, rule.snapshot)
	}
	if rule.schema.Validate(obj) != nil {
		return Event{}, ErrInvalid
	}
	clean, err := json.Marshal(obj)
	var e Event
	if err != nil || json.Unmarshal(clean, &e) != nil {
		return Event{}, ErrInvalid
	}
	e.Version, err = strconv.ParseInt(e.AggregateVersion, 10, 64)
	if err != nil || !e.consistent() {
		return Event{}, ErrInvalid
	}
	return e, nil
}

func (e Event) consistent() bool {
	d := e.Data
	s := d.Snapshot
	if s == nil {
		s = d.Document
	}
	if s != nil {
		if s.StartsAt >= s.EndsAt || (s.BidCount == 0) != (s.CurrentMinor == nil) {
			return false
		}
		if s.CurrentMinor != nil {
			current, _ := strconv.ParseInt(*s.CurrentMinor, 10, 64)
			start, _ := strconv.ParseInt(s.StartMinor, 10, 64)
			if current < start {
				return false
			}
		}
	}
	switch e.EventType {
	case "AuctionPublished":
		return s.BidCount == 0 && s.Status == "PUBLISHED"
	case "AuctionCancelled":
		return s.BidCount == 0 && s.Status == "CANCELLED"
	case "AuctionClosed":
		return e.OccurredAt == d.ClosedAt && d.ClosedAt >= s.EndsAt &&
			((s.Status == "UNSOLD" && s.BidCount == 0 && d.WinningBidID == nil) || (s.Status == "SOLD" && s.BidCount > 0 && d.WinningBidID != nil))
	case "BidAccepted":
		return s.Status == "PUBLISHED" && s.SellerOrgID != d.BidderOrgID && s.BidCount == d.Ordinal && s.CurrentMinor != nil && *s.CurrentMinor == d.AmountMinor && e.OccurredAt == d.AcceptedAt && e.OccurredAt >= s.StartsAt && e.OccurredAt < d.PreviousEndsAt && d.PreviousEndsAt <= s.EndsAt
	case "DealSettled":
		return d.SettledAt == e.OccurredAt && d.SellerOrgID != d.BuyerOrgID
	case "NotificationRecorded":
		return d.RecordedAt == e.OccurredAt
	case "AuctionSearchDocumentChanged":
		return true
	}
	return false
}
