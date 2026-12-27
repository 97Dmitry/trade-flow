package kafka

import (
	"context"
	"fmt"
	"os"
	"testing"
	"time"

	store "tradeflow.local/analytics/internal/clickhouse"
)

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
