package kafka

import (
	"context"
	"strconv"

	"github.com/twmb/franz-go/pkg/kgo"
	"tradeflow.local/analytics/internal/recovery"
)

type Quarantine struct{ Client *recovery.Client }

func (q Quarantine) Store(ctx context.Context, _ string, r *kgo.Record) error {
	headers := make([][2][]byte, 0, len(r.Headers))
	for _, h := range r.Headers {
		headers = append(headers, [2][]byte{[]byte(h.Key), h.Value})
	}
	return q.Client.Post(ctx, "store", map[string]any{"topic": r.Topic, "partition": r.Partition,
		"offset": strconv.FormatInt(r.Offset, 10), "key": r.Key, "value": r.Value, "headers": headers,
		"reason": "INVALID_EVENT"}, nil)
}
func (q Quarantine) Applied(ctx context.Context, _ string, id, event string) error {
	return q.Client.Post(ctx, "applied", map[string]string{"caseId": id, "eventId": event}, nil)
}
