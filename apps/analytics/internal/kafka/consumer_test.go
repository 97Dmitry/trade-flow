package kafka

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"testing"
	"time"

	"github.com/twmb/franz-go/pkg/kgo"
	store "tradeflow.local/analytics/internal/clickhouse"
	"tradeflow.local/analytics/internal/ingestion"
)

type recoveryCheck struct {
	Incidents
	calls int
}

func (s *recoveryCheck) Authorize(_ context.Context, id, topic string, event []byte) error {
	s.calls++
	if id != "bb20a344-f01e-420b-a49c-092c2df7f8c4" || topic != ingestion.Auctions+ingestion.Recovery || len(event) == 0 {
		return errors.New("not authorized")
	}
	return nil
}

func TestRecoveryAddress(t *testing.T) {
	body, err := os.ReadFile("../../../../libs/contracts/events/v1/examples/valid.json")
	if err != nil {
		t.Fatal(err)
	}
	const group = "tf.local.analytics.g0001"
	const id = "bb20a344-f01e-420b-a49c-092c2df7f8c4"
	const topic = ingestion.Auctions + ingestion.Recovery
	const auctionID = "96d0bb82-b07d-49d4-ae45-ec94eef1475c"
	for _, tc := range []struct {
		name, target, incident, topic, key string
		skip, failed                       bool
		calls                              int
	}{
		{"own", group, id, topic, auctionID, false, false, 1},
		{"other", "tf.local.analytics.g0002", id, topic, auctionID, true, false, 0},
		{"case", group, auctionID, topic, auctionID, false, true, 1},
		{"id", group, "bad", topic, auctionID, false, true, 0},
		{"group", "other", id, topic, auctionID, false, true, 0},
		{"key", group, id, topic, id, false, true, 0},
		{"stream", group, id, ingestion.Settlements + ingestion.Recovery, auctionID, false, true, 0},
		{"suffix", group, id, topic + ingestion.Recovery, auctionID, false, true, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			wire, err := json.Marshal(map[string]any{"caseId": tc.incident, "group": tc.target, "event": json.RawMessage(body)})
			if err != nil {
				t.Fatal(err)
			}
			check := &recoveryCheck{}
			c := Consumer{Incidents: check}
			rec := ingestion.Record{Topic: tc.topic, Key: []byte(tc.key), Value: wire, Partition: 3, Offset: 9007199254740993}
			f, skip, err := c.decode(t.Context(), group, rec)
			if skip != tc.skip || (err != nil) != tc.failed || check.calls != tc.calls {
				t.Fatalf("skip=%v err=%v calls=%d", skip, err, check.calls)
			}
			if err == nil && !skip && (f.Topic != topic || f.CaseID != id || f.Partition != 3 || f.Offset != rec.Offset) {
				t.Fatal("lost provenance")
			}
		})
	}
}

type failedStore struct {
	Incidents
	attempts int
	reason   ingestion.Reason
}

func (s *failedStore) Store(_ context.Context, _ string, _ *kgo.Record, reason ingestion.Reason) error {
	s.attempts++
	s.reason = reason
	return context.DeadlineExceeded
}

func TestQuarantineFailureStopsPrefix(t *testing.T) {
	cl, err := kgo.NewClient(kgo.ConsumerGroup("tf.local.analytics.g0001"))
	if err != nil {
		t.Fatal(err)
	}
	defer cl.Close()
	s := &failedStore{}
	c := Consumer{Incidents: s}
	r := &kgo.Record{Topic: ingestion.Auctions, Value: []byte("{"), Offset: 9}
	err = c.process(t.Context(), cl, "tf.local.analytics.g0001", []*kgo.Record{r, r})
	if err == nil || err.Error() != "QUARANTINE_REQUIRED" || s.attempts != 1 || s.reason != ingestion.InvalidEvent {
		t.Fatalf("err=%v attempts=%d reason=%v", err, s.attempts, s.reason)
	}
}

func TestReaderReportsNetworkHealthWithoutWriting(t *testing.T) {
	var changes []string
	c := Consumer{Observed: func(action string, success bool) {
		changes = append(changes, fmt.Sprintf("%s:%t", action, success))
	}}
	var hook kgo.HookBrokerRead = &c
	broker := kgo.BrokerMetadata{}
	hook.OnBrokerRead(broker, 3, 0, 0, 0, nil) // Metadata is not a Fetch.
	hook.OnBrokerRead(broker, 1, 0, 0, 0, context.DeadlineExceeded)
	hook.OnBrokerRead(broker, 1, 0, 0, 0, nil)
	if got := fmt.Sprint(changes); got != "[read:false read:true]" {
		t.Fatalf("fetch observations %s", got)
	}
}

// A separate test binary provides the interruption point. The release binary
// has no pause, fault injection environment variable or test route.
func TestInterrupt(t *testing.T) {
	if os.Getenv("TF_INTERRUPT") != "1" {
		t.Skip("requires isolated Kafka and ClickHouse")
	}
	g := os.Getenv("CH_GENERATION")
	conn, err := store.Open(g, "writer")
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Second)
	defer cancel()
	c := Consumer{Sink: store.Writer{DB: conn}, Inserted: func(int, time.Duration) { fmt.Println("INSERTED"); <-ctx.Done() }}
	if err = c.Run(ctx, g); err != nil {
		t.Fatal(err)
	}
	t.Fatal("expected process interruption")
}
