package recovery

import (
	"encoding/json"
	"testing"
)

func TestReportStatusExcludesInternalMetrics(t *testing.T) {
	var status measurement
	if err := json.Unmarshal([]byte(`{"freshness":"caught_up","gaps":[],"lagRecords":"19"}`), &status); err != nil {
		t.Fatal(err)
	}
	raw, err := json.Marshal(status.Status)
	if err != nil {
		t.Fatal(err)
	}
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(raw, &fields); err != nil {
		t.Fatal(err)
	}
	for _, key := range []string{"freshness", "measuredAt", "lastVerifiedAt", "gaps"} {
		if _, ok := fields[key]; !ok {
			t.Errorf("missing report field: %s", key)
		}
		delete(fields, key)
	}
	for key := range fields {
		t.Errorf("unexpected report field: %s", key)
	}
}

func TestMissingLagIsDistinctFromCaughtUp(t *testing.T) {
	for _, raw := range []string{`{}`, `{"lagRecords":null}`} {
		var status measurement
		if err := json.Unmarshal([]byte(raw), &status); err != nil || status.LagRecords != nil {
			t.Fatalf("%s: expected unknown lag", raw)
		}
	}
	for _, n := range []string{"0", "19"} {
		var status measurement
		raw := `{"lagRecords":"` + n + `"}`
		if err := json.Unmarshal([]byte(raw), &status); err != nil || status.LagRecords == nil {
			t.Fatalf("%s: expected measured lag", raw)
		}
		if (*status.LagRecords == 0) != (n == "0") {
			t.Fatalf("%s: wrong lag", raw)
		}
	}
}
