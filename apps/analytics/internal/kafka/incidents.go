package kafka

import (
	"context"
	"strconv"

	"github.com/twmb/franz-go/pkg/kgo"
	"tradeflow.local/analytics/internal/ingestion"
	"tradeflow.local/analytics/internal/recovery"
)

type Quarantine struct{ Client *recovery.Client }

func (q Quarantine) Store(ctx context.Context, _ string, r *kgo.Record, reason ingestion.Reason) error {
	headers := make([][2][]byte, 0, len(r.Headers))
	for _, h := range r.Headers {
		headers = append(headers, [2][]byte{[]byte(h.Key), h.Value})
	}
	return q.Client.Post(ctx, "store", map[string]any{"topic": r.Topic, "partition": r.Partition,
		"offset": strconv.FormatInt(r.Offset, 10), "key": r.Key, "value": r.Value, "headers": headers,
		"reason": reason}, nil)
}
func (q Quarantine) Applied(ctx context.Context, _ string, id, event string) error {
	return q.Client.Post(ctx, "applied", map[string]string{"caseId": id, "eventId": event}, nil)
}

func (q Quarantine) Progress(ctx context.Context, rows, last []*kgo.Record) error {
	type key struct {
		topic string
		part  int32
	}
	first := make(map[key]int64)
	for _, r := range rows {
		k := key{r.Topic, r.Partition}
		if _, ok := first[k]; !ok {
			first[k] = r.Offset
		}
	}
	positions := make([]map[string]any, 0, len(last))
	for _, r := range last {
		positions = append(positions, map[string]any{
			"topic": r.Topic, "partition": r.Partition,
			"offset": strconv.FormatInt(first[key{r.Topic, r.Partition}], 10),
			"end":    strconv.FormatInt(r.Offset+1, 10),
		})
	}
	return q.Client.Post(ctx, "progress", map[string]any{"positions": positions}, nil)
}
