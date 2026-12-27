package clickhouse

import (
	"errors"
	"regexp"
	"slices"
	"strings"
	"time"
)

// Mismatch is the private control protocol. Never include values from the
// database, connection errors or the input document in the diagnostic.
type Mismatch struct {
	Code      string   `json:"code"`
	Conflicts uint64   `json:"conflicts"`
	Gaps      uint64   `json:"gaps"`
	Details   []string `json:"details"`
	Truncated bool     `json:"truncated"`
}

func (m *Mismatch) Error() string { return m.Code }

var detailUUID = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`)
var detailCategory = regexp.MustCompile(`^[a-z0-9_-]{1,64}$`)

func validDetail(key string) bool {
	if len(key) > 96 {
		return false
	}
	parts := strings.Split(key, ":")
	if len(parts) == 2 {
		switch parts[0] {
		case "bid", "lot", "deal", "report":
			return detailUUID.MatchString(parts[1])
		}
	}
	if len(parts) != 4 || parts[0] != "control" {
		return false
	}
	layout := time.DateOnly
	if parts[1] == "turnover" && len(parts[2]) == 7 {
		layout = "2006-01"
	}
	at, err := time.Parse(layout, parts[2])
	if err != nil || at.Year() == 0 {
		return false
	}
	return parts[1] == "activity" && detailUUID.MatchString(parts[3]) ||
		parts[1] == "turnover" && detailCategory.MatchString(parts[3])
}

func newMismatch(conflicts, gaps uint64, keys []string) error {
	for _, key := range keys {
		if !validDetail(key) {
			return errors.New("ANALYTICS_PROTOCOL")
		}
	}
	slices.Sort(keys)
	keys = slices.Compact(keys)
	details := append([]string{}, keys[:min(8, len(keys))]...)
	return &Mismatch{Code: "ANALYTICS_MISMATCH", Conflicts: conflicts, Gaps: gaps, Details: details, Truncated: len(keys) > 8}
}
