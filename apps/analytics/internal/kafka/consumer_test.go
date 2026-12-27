package kafka

import (
	"context"
	"fmt"
	"os"
	"testing"
	"time"

	"github.com/twmb/franz-go/pkg/kgo"
	store "tradeflow.local/analytics/internal/clickhouse"
)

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
