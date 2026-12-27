package migrations

import (
	"context"
	"crypto/sha256"
	"embed"
	"errors"
	"fmt"
	"strings"

	"github.com/ClickHouse/clickhouse-go/v2"
)

//go:embed *.sql
var files embed.FS

// These two files were reindented after release. Keep the recorded identity
// for both upgrade and rollback. Any other byte change gets its own checksum.
func digest(name string, body []byte) string {
	sum := fmt.Sprintf("%x", sha256.Sum256(body))

	switch {
	case name == "0001_events.sql" && sum == "414a961c0750ea0159d36050f8c95f7615d9529c0fbcec6c1f877c9495344b1f":
		return "8d08300009c92b7811bb9be37c0f51d77a5c54bd903207acd2b0741178ff6138"
	case name == "0002_canonical_views.sql" && sum == "caa2f63ee5799205b16afb2f5a5bf4cf993e9bd267703c46c192057005f1e5d1":
		return "4c2cb254337818e36ec58024ddc5f863e457a55c1af4664542d1fb0d40e94208"
	default:
		return sum
	}
}

func Compatible(ctx context.Context, db clickhouse.Conn) error {
	entries, err := files.ReadDir(".")
	if err != nil {
		return err
	}
	var n uint64
	if err = db.QueryRow(ctx, "SELECT count() FROM migrations").Scan(&n); err != nil {
		return err
	}
	if n != uint64(len(entries)) {
		return errors.New("INCOMPATIBLE_SCHEMA")
	}
	for _, entry := range entries {
		body, err := files.ReadFile(entry.Name())
		if err != nil {
			return err
		}
		var stored string
		if err = db.QueryRow(ctx, "SELECT digest FROM migrations WHERE file = ?", entry.Name()).Scan(&stored); err != nil {
			return err
		}
		if stored != digest(entry.Name(), body) {
			return errors.New("MIGRATION_CHECKSUM")
		}
	}
	return nil
}

func Apply(ctx context.Context, admin, db clickhouse.Conn, name, reader, writer string) error {
	if len(reader) < 32 || len(writer) < 32 || writer == reader {
		return errors.New("invalid role configuration")
	}
	if err := admin.Exec(ctx, "CREATE DATABASE IF NOT EXISTS "+name); err != nil {
		return err
	}
	if err := db.Exec(ctx, `
		CREATE TABLE IF NOT EXISTS migrations (
			file String,
			digest String
		)
		ENGINE = MergeTree
		ORDER BY file
	`); err != nil {
		return err
	}
	entries, err := files.ReadDir(".")
	if err != nil {
		return err
	}
	for _, entry := range entries {
		body, err := files.ReadFile(entry.Name())
		if err != nil {
			return err
		}
		sum := digest(entry.Name(), body)
		var old []string
		if err = db.QueryRow(ctx, "SELECT groupUniqArray(digest) FROM migrations WHERE file = ?", entry.Name()).Scan(&old); err != nil {
			return err
		}
		if len(old) > 0 {
			if len(old) != 1 || old[0] != sum {
				return fmt.Errorf("migration checksum: %s", entry.Name())
			}
			continue
		}
		for _, q := range strings.Split(string(body), ";") {
			if q = strings.TrimSpace(q); q != "" {
				if err = db.Exec(ctx, q); err != nil {
					return fmt.Errorf("%s: %w", entry.Name(), err)
				}
			}
		}
		if err = db.Exec(ctx, "INSERT INTO migrations VALUES (?, ?)", entry.Name(), sum); err != nil {
			return err
		}
	}
	for role, password := range map[string]string{"reader": reader, "writer": writer} {
		query := fmt.Sprintf("CREATE USER IF NOT EXISTS %s IDENTIFIED WITH sha256_hash BY '%x'", role, sha256.Sum256([]byte(password)))
		if err = admin.Exec(ctx, query); err != nil {
			return errors.New("cannot configure ClickHouse role")
		}
	}
	if err = admin.Exec(ctx, "GRANT SELECT ON "+name+".* TO reader"); err != nil {
		return err
	}
	for _, table := range []string{"events", "baseline_lots", "baseline_bids", "baseline_deals"} {
		if err = admin.Exec(ctx, "GRANT INSERT ON "+name+"."+table+" TO writer"); err != nil {
			return err
		}
	}
	return nil
}
