package recovery

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestReportMeasurementScope(t *testing.T) {
	for _, c := range []struct {
		gen  string
		age  time.Duration
		gaps []string
		want string
	}{
		{"g0001", time.Second, []string{}, "caught_up"},
		{"g0002", time.Second, []string{}, "unknown"},
		{"g0001", -time.Minute, []string{}, "unknown"},
		{"g0001", 16 * time.Second, []string{}, "unknown"},
		{"g0001", time.Second, []string{"PRIVATE_INCIDENT"}, "unknown"},
		{"g0001", time.Second, []string{"QUARANTINE", "QUARANTINE"}, "incomplete"},
	} {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			json.NewEncoder(w).Encode(map[string]any{
				"generation": c.gen, "measuredAt": time.Now().Add(-c.age), "gaps": c.gaps,
				"freshness": "caught_up", "lagRecords": "0",
			})
		}))
		client := New("g0001")
		client.address, client.secret = server.URL, []byte(strings.Repeat("s", 32))
		status := client.Status(context.Background())
		server.Close()
		if status.Freshness != c.want || len(status.Gaps) > 1 ||
			(c.want == "unknown" && (status.Measured != nil || len(status.Gaps) != 1 || status.Gaps[0] != "TELEMETRY_UNAVAILABLE")) {
			t.Errorf("expected %s for %+v, got %+v", c.want, c, status)
		}
	}
}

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
