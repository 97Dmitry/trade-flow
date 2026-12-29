package clickhouse

import (
	"os"
	"strings"
	"testing"

	"tradeflow.local/analytics/migrations"
)

// Вызывается только из изолированной проверки восстановления: одна тестовая
// база на том же сервере, без DDL и инъекции ошибок в бинарнике оператора.
func TestHistoricalDelivery(t *testing.T) {
	action := os.Getenv("TF_DELIVERY_TEST")
	if action == "" {
		t.Skip("requires isolated recovery runner")
	}
	if len(os.Getenv("TF_RUN")) != 16 || !strings.HasPrefix(os.Getenv("CH_ADDR"), "127.0.0.1:") || os.Getenv("CH_GENERATION") != "g0130" {
		t.Fatal("expected isolated recovery fixture")
	}
	admin, err := Open("", "ddl")
	if err != nil {
		t.Fatal("missing test administrator")
	}
	defer admin.Close()
	db, err := Open("g0130", "ddl")
	if err != nil {
		t.Fatal("missing test generation")
	}
	defer db.Close()
	ctx := t.Context()
	exec := func(query string, params ...any) {
		t.Helper()
		if err := db.Exec(ctx, query, params...); err != nil {
			t.Fatalf("fixture query: %T", err)
		}
	}
	switch action {
	case "upgrade":
		if err := admin.Exec(ctx, "CREATE DATABASE analytics_g0130"); err != nil {
			t.Fatal("expected a fresh database")
		}
		exec(`CREATE TABLE migrations (file String, digest String) ENGINE = MergeTree ORDER BY file`)
		for _, old := range [][2]string{
			{"0001_events.sql", "8d08300009c92b7811bb9be37c0f51d77a5c54bd903207acd2b0741178ff6138"},
			{"0002_canonical_views.sql", "4c2cb254337818e36ec58024ddc5f863e457a55c1af4664542d1fb0d40e94208"},
		} {
			sql, err := os.ReadFile("apps/analytics/migrations/" + old[0])
			if err != nil {
				t.Fatal(err)
			}
			for _, query := range strings.Split(string(sql), ";") {
				if strings.TrimSpace(query) != "" {
					exec(query)
				}
			}
			exec("INSERT INTO migrations VALUES (?, ?)", old[0], old[1])
		}
		exec("INSERT INTO events SELECT * EXCEPT (recovery_case) FROM analytics_g0002.events")
		if migrations.Compatible(ctx, db) == nil {
			t.Fatal("old schema accepted")
		}
		for range 2 {
			if err := migrations.Apply(ctx, admin, db, "analytics_g0130", os.Getenv("CH_READER_PASSWORD"), os.Getenv("CH_WRITER_PASSWORD")); err != nil {
				t.Fatalf("upgrade failed: %T", err)
			}
		}
		if migrations.Compatible(ctx, db) != nil {
			t.Fatal("upgraded schema rejected")
		}
	case "replay":
		// Тот же offset после перезапуска: новая версия уже записывает ID случая.
		exec(`INSERT INTO events SELECT * FROM analytics_g0002.events
			WHERE recovery_case != '' AND event_type = 'DealSettled' LIMIT 1`)
	case "foreign":
		exec(`INSERT INTO events SELECT * FROM analytics_g0001.events
			WHERE recovery_case != '' AND event_type = 'DealSettled' LIMIT 1`)
	case "source":
		exec(`INSERT INTO events SELECT * REPLACE ('tradeflow.settlements.v1.recovery.search' AS source_topic)
			FROM analytics_g0002.events WHERE recovery_case != '' AND event_type = 'DealSettled' LIMIT 1`)
	default:
		t.Fatal("unknown fixture")
	}
}
