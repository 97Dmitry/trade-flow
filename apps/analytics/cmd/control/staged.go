package main

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	store "tradeflow.local/analytics/internal/clickhouse"
)

type importer interface {
	Import(context.Context, store.Part) error
}

func verified(path, digest string) ([]byte, error) {
	data, err := os.ReadFile(path)
	if err != nil || fmt.Sprintf("%x", sha256.Sum256(data)) != digest {
		return nil, errors.New("STAGED_CHECKSUM")
	}
	return data, nil
}

// The digest comes from the operator over a separate channel, never from the
// mounted directory. Partial imports cannot pass the independent PG comparison.
func staged(ctx context.Context, directory, gen, digest string, w importer) (int, error) {
	raw, err := verified(filepath.Join(directory, "manifest.json"), digest)
	if err != nil {
		return 0, err
	}
	var m struct {
		Consumer, Group, Status string
		Parts                   int
		Checksums               []string
	}
	if json.Unmarshal(raw, &m) != nil || m.Consumer != "analytics" || m.Group != "tf.local.analytics."+gen || m.Status != "staged" || len(m.Checksums) != m.Parts || m.Checksums == nil {
		return 0, errors.New("INVALID_MANIFEST")
	}
	count := 0
	for i, checksum := range m.Checksums {
		data, err := verified(filepath.Join(directory, strconv.Itoa(i)+".ndjson"), checksum)
		if err != nil {
			return 0, err
		}
		var part store.Part
		if json.Unmarshal(data, &part) != nil || part.Events == nil {
			return 0, errors.New("INVALID_PART")
		}
		if err = w.Import(ctx, part); err != nil {
			return 0, err
		}
		count += len(part.Events)
	}
	return count, nil
}
