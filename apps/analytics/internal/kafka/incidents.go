package kafka

import (
	"context"
	"encoding/json"
	"errors"
	"regexp"
	"strconv"
	"strings"

	"github.com/twmb/franz-go/pkg/kgo"
	"tradeflow.local/analytics/internal/ingestion"
	"tradeflow.local/analytics/internal/recovery"
)

type Quarantine struct{ Client *recovery.Client }

var groupID = regexp.MustCompile(`^tf\.local\.analytics\.g[0-9]{1,16}$`)
var errRecovery = errors.New("INVALID_RECOVERY")

// Проверяем адрес и событие до записи. Чужая доставка проходит только
// через общий контроль формата; подтвердить её вправе лишь сам адресат.
func (c *Consumer) decode(ctx context.Context, group string, rec ingestion.Record) (ingestion.Fact, bool, error) {
	switch rec.Topic {
	case ingestion.Auctions, ingestion.Settlements:
		f, err := ingestion.Decode(rec)
		return f, false, err
	case ingestion.Auctions + ingestion.Recovery, ingestion.Settlements + ingestion.Recovery:
	default:
		return ingestion.Fact{}, false, errRecovery
	}
	var body map[string]json.RawMessage
	var target, id string
	if json.Unmarshal(rec.Value, &body) != nil || len(body) != 3 ||
		json.Unmarshal(body["group"], &target) != nil || !groupID.MatchString(target) ||
		json.Unmarshal(body["caseId"], &id) != nil || !ingestion.ValidCaseID(id) {
		return ingestion.Fact{}, false, errRecovery
	}
	physical := rec.Topic
	rec.Topic = strings.TrimSuffix(physical, ingestion.Recovery)
	rec.Value = body["event"]
	f, err := ingestion.Decode(rec)
	if err != nil || rec.Partition < 0 || rec.Offset < 0 {
		return ingestion.Fact{}, false, errRecovery
	}
	if target != group {
		return ingestion.Fact{}, true, nil
	}
	if c.Incidents == nil || c.Incidents.Authorize(ctx, id, physical, rec.Value) != nil {
		return ingestion.Fact{}, false, errors.New("RECOVERY_NOT_AUTHORIZED")
	}
	f.Topic, f.CaseID = physical, id
	return f, false, nil
}

func (q Quarantine) Authorize(ctx context.Context, id, topic string, event []byte) error {
	return q.Client.Post(ctx, "authorize", map[string]any{
		"caseId": id, "topic": topic, "event": json.RawMessage(event),
	}, nil)
}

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
