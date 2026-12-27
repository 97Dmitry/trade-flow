package analytics

import (
	"errors"
	"math/big"
	"time"
)

const MaxCount = 1<<53 - 1

type Period struct{ From, To time.Time }

func Range(from, to string, limit bool) (Period, error) {
	a, err := time.Parse(time.RFC3339Nano, from)
	b, err2 := time.Parse(time.RFC3339Nano, to)
	if err != nil || err2 != nil || !a.Before(b) || a.Year() < 1970 || b.Year() > 2200 || limit && b.Sub(a) > 366*24*time.Hour {
		return Period{}, errors.New("INVALID_PERIOD")
	}
	return Period{a.UTC(), b.UTC()}, nil
}

type Total struct {
	Count uint64 `json:"count"`
	Sum   string `json:"sumMinor"`
}
type Summary struct {
	Purchases    Total    `json:"purchases"`
	Sales        Total    `json:"sales"`
	Won          uint64   `json:"wonLots"`
	Participated uint64   `json:"participatedSoldLots"`
	Percent      *float64 `json:"winRatePercent"`
}

// Percent rounds a non-negative rational to hundredths (half up).
func Percent(n, d uint64) *float64 {
	if d == 0 || n > d {
		return nil
	}
	x, y := new(big.Int).SetUint64(n), new(big.Int).SetUint64(d)
	x.Mul(x, big.NewInt(10000))
	x.Add(x, new(big.Int).Rsh(new(big.Int).Set(y), 1))
	value := float64(x.Quo(x, y).Int64()) / 100
	return &value
}
