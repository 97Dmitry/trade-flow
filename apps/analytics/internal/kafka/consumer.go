package kafka

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"strings"
	"sync/atomic"
	"time"

	"github.com/twmb/franz-go/pkg/kgo"
	"github.com/twmb/franz-go/pkg/sasl/plain"
	"tradeflow.local/analytics/internal/ingestion"
)

type Sink interface {
	Insert(context.Context, []ingestion.Fact) error
}
type Incidents interface {
	Store(context.Context, string, *kgo.Record, ingestion.Reason) error
	Applied(context.Context, string, string, string) error
	Progress(context.Context, []*kgo.Record, []*kgo.Record) error
}
type Consumer struct {
	Sink      Sink
	Incidents Incidents
	Inserted  func(int, time.Duration)
	Retried   func()
	Observed  func(string, bool)
	Joined    func(bool)
	lost      atomic.Bool
}

func (c *Consumer) observe(action string, ok bool) {
	if c.Observed != nil {
		c.Observed(action, ok)
	}
}

func (c *Consumer) membership(joined bool) {
	if c.Joined != nil {
		c.Joined(joined)
	}
}

// Fetch responses include the idle case. A successful read alone does not
// mean that insertion or offset confirmation has completed.
func (c *Consumer) OnBrokerRead(_ kgo.BrokerMetadata, key int16, _ int, _, _ time.Duration, err error) {
	const fetch int16 = 1
	if key == fetch {
		c.observe("read", err == nil)
	}
}

func (c *Consumer) Run(ctx context.Context, generation string) error {
	defer c.membership(false)
	pw, addr := os.Getenv("KAFKA_PASSWORD"), os.Getenv("KAFKA_BROKERS")
	if pw == "" || addr == "" || generation == "" {
		return errors.New("invalid broker config")
	}
	group := "tf.local.analytics." + generation
	topics := []string{ingestion.Auctions, ingestion.Settlements}
	for _, topic := range topics {
		topics = append(topics, topic+".recovery.analytics")
	}
	cl, err := kgo.NewClient(kgo.SeedBrokers(strings.Split(addr, ",")...), kgo.ConsumerGroup(group),
		kgo.ClientID("analytics"), kgo.SASL(plain.Auth{User: "analytics", Pass: pw}.AsMechanism()),
		kgo.DisableAutoCommit(), kgo.BlockRebalanceOnPoll(), kgo.ConsumeTopics(topics...),
		kgo.ConsumeStartOffset(kgo.NewOffset().AtStart()), kgo.ConsumeResetOffset(kgo.NoResetOffset()),
		kgo.SessionTimeout(30*time.Second), kgo.RebalanceTimeout(50*time.Second), kgo.HeartbeatInterval(3*time.Second),
		kgo.FetchMaxBytes(ingestion.MaxBytes), kgo.FetchMaxPartitionBytes(ingestion.MaxBytes),
		kgo.FetchMinBytes(1024*1024), kgo.FetchMaxWait(850*time.Millisecond), kgo.MaxConcurrentFetches(1),
		kgo.WithHooks(c),
		kgo.OnPartitionsAssigned(func(context.Context, *kgo.Client, map[string][]int32) { c.membership(true) }),
		kgo.OnPartitionsRevoked(func(context.Context, *kgo.Client, map[string][]int32) { c.membership(false) }),
		kgo.OnPartitionsLost(func(context.Context, *kgo.Client, map[string][]int32) {
			c.membership(false)
			c.lost.Store(true)
		}))
	if err != nil {
		return err
	}
	defer cl.CloseAllowingRebalance()
	for ctx.Err() == nil {
		fetch := cl.PollRecords(ctx, ingestion.MaxEvents)
		if ctx.Err() != nil {
			return nil
		}
		if c.lost.Load() {
			return errors.New("ASSIGNMENT_LOST")
		}
		if err := fetch.Err(); err != nil {
			c.observe("cycle", false)
			return err
		}
		rows := fetch.Records()
		if len(rows) == 0 {
			cl.AllowRebalance()
			continue
		}
		// A single outstanding poll, one synchronous writer. Do not block a
		// rebalance beyond the session timeout, even during shutdown.
		work, done := context.WithTimeout(context.WithoutCancel(ctx), 18*time.Second)
		err = c.process(work, cl, group, rows)
		done()
		c.observe("cycle", err == nil)
		cl.AllowRebalance()
		if err != nil {
			return err
		}
	}
	return nil
}

func (c *Consumer) process(ctx context.Context, cl *kgo.Client, group string, rows []*kgo.Record) error {
	member, epoch := cl.GroupMetadata()
	seen := make(map[string]map[int32]bool)
	pause := make(map[string][]int32)
	records := make([]ingestion.Record, len(rows))
	handled := make([]bool, len(rows))
	type fix struct{ Case, Event string }
	var fixes []fix
	var facts []ingestion.Fact
	size := 0
	for i, r := range rows {
		if seen[r.Topic] == nil {
			seen[r.Topic] = make(map[int32]bool)
		}
		if !seen[r.Topic][r.Partition] {
			pause[r.Topic] = append(pause[r.Topic], r.Partition)
			seen[r.Topic][r.Partition] = true
		}
		rec := ingestion.Record{Topic: r.Topic, Partition: r.Partition, Offset: r.Offset, Key: r.Key, Value: r.Value}
		records[i] = rec
		caseID := ""
		if strings.HasSuffix(r.Topic, ".recovery.analytics") {
			var body struct {
				Group, CaseID string
				Event         json.RawMessage
			}
			if json.Unmarshal(r.Value, &body) != nil || body.Group == "" || body.CaseID == "" {
				return errors.New("INVALID_RECOVERY")
			}
			if body.Group != group {
				handled[i] = true
				continue
			}
			rec.Topic = strings.TrimSuffix(r.Topic, ".recovery.analytics")
			rec.Value = body.Event
			caseID = body.CaseID
		}
		f, err := ingestion.Decode(rec)
		if err != nil {
			var reason ingestion.Reason
			if !errors.As(err, &reason) {
				return err
			}
			if c.Incidents == nil || c.Incidents.Store(ctx, group, r, reason) != nil {
				return errors.New("QUARANTINE_REQUIRED")
			}
			handled[i] = true
			continue
		}
		if len(rec.Value) > ingestion.MaxBytes {
			return errors.New("RECORD_TOO_LARGE")
		}
		if size+len(rec.Value) > ingestion.MaxBytes {
			if err = c.write(ctx, cl, pause, facts); err != nil {
				return err
			}
			facts = nil
			size = 0
		}
		f.Topic = r.Topic
		facts = append(facts, f)
		size += len(rec.Value)
		if caseID != "" {
			fixes = append(fixes, fix{caseID, f.EventID})
		}
		handled[i] = true
	}
	if err := c.write(ctx, cl, pause, facts); err != nil {
		return err
	}
	for _, v := range fixes {
		if c.Incidents == nil || c.Incidents.Applied(ctx, group, v.Case, v.Event) != nil {
			return errors.New("RECOVERY_NOT_RECORDED")
		}
	}
	var last []*kgo.Record
	for _, i := range ingestion.Prefix(records, handled) {
		last = append(last, rows[i])
	}
	if id, gen := cl.GroupMetadata(); c.lost.Load() || id != member || gen != epoch {
		return errors.New("STALE_ASSIGNMENT")
	}
	if c.Incidents != nil {
		if err := c.Incidents.Progress(ctx, rows, last); err != nil {
			return errors.New("PROGRESS_NOT_RECORDED")
		}
		if id, gen := cl.GroupMetadata(); c.lost.Load() || id != member || gen != epoch {
			return errors.New("STALE_ASSIGNMENT")
		}
	}
	err := cl.CommitRecords(ctx, last...)
	c.observe("commit", err == nil)
	return err
}

func (c *Consumer) write(ctx context.Context, cl *kgo.Client, pause map[string][]int32, facts []ingestion.Fact) error {
	if len(facts) == 0 {
		return nil
	}
	cl.PauseFetchPartitions(pause)
	defer cl.ResumeFetchPartitions(pause)
	start := time.Now()
	for backoff := 150 * time.Millisecond; ; backoff = min(2*backoff, 2*time.Second) {
		attempt, cancel := context.WithTimeout(ctx, 4*time.Second)
		err := c.Sink.Insert(attempt, facts)
		cancel()
		c.observe("write", err == nil)
		if err == nil {
			if c.Inserted != nil {
				c.Inserted(len(facts), time.Since(start))
			}
			return nil
		}
		if c.Retried != nil {
			c.Retried()
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(backoff):
		}
	}
}
