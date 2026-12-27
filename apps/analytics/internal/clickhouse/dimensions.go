package clickhouse

import (
	"errors"
	"math/big"
	"sort"
	"strconv"
	"time"
)

type Control struct {
	ID       string `json:"id"`
	Total    int    `json:"total"`
	Sum      string `json:"sumMinor"`
	Known    int    `json:"known"`
	Late     int    `json:"late"`
	Extended int    `json:"extended"`
}

// Use the report's actual dimensions. In particular, turnover uses the
// category of the winning bid rather than that of the last lot snapshot.
func dimensions(s State) ([]Control, error) {
	byKey := make(map[string]*Control)
	category := make(map[string]string)
	extensions := make(map[string]bool)
	count := func(key string) *Control {
		if byKey[key] == nil {
			byKey[key] = &Control{ID: key, Sum: "0"}
		}
		byKey[key].Total++
		return byKey[key]
	}

	for _, b := range s.Bids {
		category[b.ID] = b.Category
		at, err := strconv.ParseInt(b.AcceptedAt, 10, 64)
		if err != nil {
			return nil, err
		}
		day := time.UnixMilli(at).UTC().Format(time.DateOnly)
		c := count("activity:" + day + ":" + b.Seller)
		if b.PreviousEndsAt == "" {
			continue
		}

		prev, err := strconv.ParseInt(b.PreviousEndsAt, 10, 64)
		if err != nil {
			return nil, err
		}
		end, err := strconv.ParseInt(b.EndsAt, 10, 64)
		if err != nil {
			return nil, err
		}
		c.Known++
		if prev > at && prev-at <= 30000 {
			c.Late++
		}
		key := c.ID + ":" + b.AuctionID
		if end > prev && !extensions[key] {
			extensions[key] = true
			c.Extended++
		}
	}

	for _, d := range s.Deals {
		at, err := strconv.ParseInt(d.SettledAt, 10, 64)
		if err != nil {
			return nil, err
		}
		amount, ok := new(big.Int).SetString(d.Amount, 10)
		if !ok {
			return nil, errors.New("invalid settlement amount")
		}
		day := time.UnixMilli(at).UTC().Format(time.DateOnly)
		for _, bucket := range []string{day, day[:7]} {
			c := count("turnover:" + bucket + ":" + category[d.WinningBidID])
			sum, _ := new(big.Int).SetString(c.Sum, 10)
			c.Sum = sum.Add(sum, amount).String()
		}
	}
	rows := make([]Control, 0, len(byKey))
	for _, row := range byKey {
		rows = append(rows, *row)
	}
	sort.Slice(rows, func(i, j int) bool { return rows[i].ID < rows[j].ID })
	return rows, nil
}
