package clickhouse

import (
	"encoding/json"
	"os"
	"slices"
	"strings"
	"testing"
)

func TestMismatchContract(t *testing.T) {
	data, err := os.ReadFile("testdata/mismatch.json")
	if err != nil {
		t.Fatal(err)
	}
	var sample Mismatch
	if err := json.Unmarshal(data, &sample); err != nil {
		t.Fatal(err)
	}
	reversed := slices.Clone(sample.Details)
	slices.Reverse(reversed)
	want, err := json.Marshal(sample)
	if err != nil {
		t.Fatal(err)
	}
	result, err := json.Marshal(newMismatch(12, 3, append(reversed, reversed[0])))
	if err != nil || string(result) != string(want) {
		t.Fatal("operator contract changed")
	}
	tooMany := append(reversed, "control:turnover:2025-03:tools", "control:turnover:2025-04:parts")
	m, ok := newMismatch(12, 3, tooMany).(*Mismatch)
	if !ok || !m.Truncated || len(m.Details) != 8 || !slices.IsSorted(m.Details) || m.Conflicts != 12 || m.Gaps != 3 {
		t.Fatal("unstable truncation")
	}
	for _, key := range []string{"control:turnover:2025-02-29:parts", "control:turnover:2025-01:x\nsecret", "report:invalid", "control:turnover:2025-01:" + strings.Repeat("a", 65)} {
		if _, ok := newMismatch(0, 0, []string{key}).(*Mismatch); ok {
			t.Fatal("unsafe operator detail")
		}
	}
}
