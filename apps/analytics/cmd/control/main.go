package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"time"

	"tradeflow.local/analytics/internal/analytics"
	store "tradeflow.local/analytics/internal/clickhouse"
	"tradeflow.local/analytics/migrations"
)

func run(ctx context.Context, args []string) (any, error) {
	if len(args) == 0 {
		return nil, errors.New("command required")
	}
	command := args[0]
	gen := os.Getenv("CH_GENERATION")
	if gen == "" {
		return nil, errors.New("generation required")
	}
	role := "reader"
	if command == "migrate" {
		role = "ddl"
	}
	if command == "import" || command == "staged" {
		role = "writer"
	}
	db, err := store.Open(gen, role)
	if err != nil {
		return nil, err
	}
	defer db.Close()
	r := store.Reader{DB: db}
	switch command {
	case "staged":
		if len(args) != 2 {
			return nil, errors.New("STAGED_DIGEST_REQUIRED")
		}
		return staged(ctx, "/incoming/"+gen, gen, args[1], store.Writer{DB: db})
	case "migrate":
		admin, err := store.Open("", "ddl")
		if err != nil {
			return nil, err
		}
		defer admin.Close()
		return gen, migrations.Apply(ctx, admin, db, "analytics_"+gen, os.Getenv("CH_READER_PASSWORD"), os.Getenv("CH_WRITER_PASSWORD"))
	case "inspect", "verify":
		if command == "verify" {
			if err := migrations.Compatible(ctx, db); err != nil {
				return nil, err
			}
		}
		s, err := r.Inspect(ctx)
		if err != nil {
			return nil, err
		}
		if command == "verify" {
			if s.Conflicts+s.Gaps != 0 {
				return nil, errors.New("PROJECTION_MISMATCH")
			}
			return map[string]any{"bids": len(s.Bids), "deals": len(s.Deals), "rows": s.Rows}, nil
		}
		return s, nil
	case "summary":
		if len(args) != 4 {
			return nil, errors.New("org from to required")
		}
		p, err := analytics.Range(args[2], args[3], false)
		if err != nil {
			return nil, err
		}
		health, err := r.Health(ctx)
		if err != nil {
			return nil, err
		}
		return r.Summary(ctx, args[1], p, health.Conflicts+health.Gaps == 0)
	case "reconcile":
		if err := migrations.Compatible(ctx, db); err != nil {
			return nil, err
		}
		var expected store.Reference
		input := &io.LimitedReader{R: os.Stdin, N: (32 << 20) + 1}
		decoder := json.NewDecoder(input)
		decoder.DisallowUnknownFields()
		if err := decoder.Decode(&expected); err != nil {
			return nil, err
		}
		if decoder.Decode(&struct{}{}) != io.EOF || input.N == 0 {
			return nil, errors.New("BAD_REFERENCE")
		}
		return r.Reconcile(ctx, expected)
	case "import":
		d := json.NewDecoder(os.Stdin)
		var count int
		for {
			var part store.Part
			if err = d.Decode(&part); err == io.EOF {
				break
			}
			if err != nil {
				return nil, err
			}
			if err = (store.Writer{DB: db}).Import(ctx, part); err != nil {
				return nil, err
			}
			count += len(part.Events)
		}
		return count, nil
	}
	return nil, errors.New("unknown command")
}
func main() {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()
	v, err := run(ctx, os.Args[1:])
	if err != nil {
		if len(os.Args) >= 2 && os.Args[1] == "reconcile" {
			var mismatch *store.Mismatch
			switch {
			case errors.As(err, &mismatch):
				_ = json.NewEncoder(os.Stderr).Encode(mismatch)
			case errors.Is(err, store.ErrSource):
				fmt.Fprintln(os.Stderr, `{"code":"ANALYTICS_UNPROVEN_SOURCE"}`)
			case errors.Is(err, context.DeadlineExceeded):
				fmt.Fprintln(os.Stderr, `{"code":"ANALYTICS_TIMEOUT"}`)
			case err.Error() == "ANALYTICS_PROTOCOL":
				fmt.Fprintln(os.Stderr, `{"code":"ANALYTICS_PROTOCOL"}`)
			default:
				fmt.Fprintln(os.Stderr, `{"code":"ANALYTICS_UNAVAILABLE"}`)
			}
		} else {
			fmt.Fprintln(os.Stderr, "control:", err)
		}
		os.Exit(1)
	}
	if json.NewEncoder(os.Stdout).Encode(v) != nil {
		os.Exit(1)
	}
}
