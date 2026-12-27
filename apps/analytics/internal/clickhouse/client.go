package clickhouse

import (
	"context"
	"errors"
	"os"
	"regexp"
	"time"

	ch "github.com/ClickHouse/clickhouse-go/v2"
)

var generation = regexp.MustCompile(`^g[0-9]{1,16}$`)

func Open(g string, role string) (ch.Conn, error) {
	if (g != "" && !generation.MatchString(g)) || role != os.Getenv("CH_USER") ||
		os.Getenv("CH_PASSWORD") == "" || os.Getenv("CH_ADDR") == "" {
		return nil, errors.New("invalid ClickHouse configuration")
	}
	name := "default"
	if g != "" {
		name = "analytics_" + g
	}
	return ch.Open(&ch.Options{
		Addr:        []string{os.Getenv("CH_ADDR")},
		Auth:        ch.Auth{Database: name, Username: role, Password: os.Getenv("CH_PASSWORD")},
		DialTimeout: 2 * time.Second, ReadTimeout: 12 * time.Second, MaxOpenConns: 6, MaxIdleConns: 3,
		Settings: ch.Settings{"async_insert": 0, "max_threads": 3, "max_execution_time": 10, "max_memory_usage": 800000000},
	})
}

func Params(ctx context.Context, values ch.Parameters) context.Context {
	return ch.Context(ctx, ch.WithParameters(values))
}
