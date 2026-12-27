// Package recovery sends incidents to an authenticated core endpoint. The
// projection processes never receive a PostgreSQL connection or credentials.
package recovery

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"slices"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

type Client struct {
	address, group string
	secret         []byte
	http           *http.Client
}

// Status is embedded in the strict report contract. Consumer diagnostics stay
// in the private control response and cannot extend that contract.
type Status struct {
	Blocked      bool       `json:"-"`
	Freshness    string     `json:"freshness"`
	LastVerified *time.Time `json:"lastVerifiedAt"`
	Measured     *time.Time `json:"measuredAt"`
	Gaps         []string   `json:"gaps"`
}
type measurement struct {
	Status
	Blocked    bool     `json:"blocked"`
	Generation string   `json:"generation"`
	LagRecords *float64 `json:"lagRecords,string"`
}

// Missing telemetry never clears an observed defect. Only these public
// reasons can cross the boundary; incident keys stay in the control plane.
func (s *Status) Add(reason string) {
	switch reason {
	case "INCOMPLETE_HISTORY", "PROJECTION_MISMATCH", "QUARANTINE", "RANGE_LOST", "MISSING_DEADLINE":
		s.Freshness = "incomplete"
	default:
		reason = "TELEMETRY_UNAVAILABLE"
		if s.Freshness != "incomplete" {
			s.Freshness = "unknown"
		}
	}
	if !slices.Contains(s.Gaps, reason) {
		s.Gaps = append(s.Gaps, reason)
	}
}

func (s Status) ParticipationKnown() bool {
	for _, gap := range s.Gaps {
		if gap != "MISSING_DEADLINE" && gap != "TELEMETRY_UNAVAILABLE" {
			return false
		}
	}
	return true
}

func New(generation string) *Client {
	return &Client{address: os.Getenv("PROJECTION_URL"), group: "tf.local.analytics." + generation,
		secret: []byte(os.Getenv("PROJECTION_KEY")), http: &http.Client{Timeout: 5 * time.Second,
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
}
func (c *Client) Post(ctx context.Context, operation string, data, result any) error {
	if len(c.secret) < 32 || c.address == "" {
		return errors.New("CONTROL_UNCONFIGURED")
	}
	now := time.Now()
	raw, err := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims{
		"iss": "analytics", "sub": c.group, "aud": "projection-control", "operation": operation,
		"iat": now.Unix(), "exp": now.Add(20 * time.Second).Unix(),
	}).SignedString(c.secret)
	if err != nil {
		return err
	}
	buf, err := json.Marshal(data)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.address+"/analytics/"+operation, bytes.NewReader(buf))
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+raw)
	req.Header.Set("Content-Type", "application/json")
	resp, err := c.http.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return errors.New("CONTROL_UNAVAILABLE")
	}
	limited := io.LimitReader(resp.Body, 4096)
	if result == nil {
		_, err = io.Copy(io.Discard, limited)
		return err
	}
	return json.NewDecoder(limited).Decode(result)
}
func (c *Client) Status(ctx context.Context) Status {
	return c.measure(ctx).Status
}
func (c *Client) Lag(ctx context.Context) *float64 {
	return c.measure(ctx).LagRecords
}
func (c *Client) measure(ctx context.Context) measurement {
	var s measurement
	unknown := measurement{Status: Status{Freshness: "unknown", Gaps: []string{"TELEMETRY_UNAVAILABLE"}}}
	if c.Post(ctx, "status", struct{}{}, &s) != nil || s.Measured == nil ||
		"tf.local.analytics."+s.Generation != c.group || s.Gaps == nil {
		return unknown
	}
	if s.Blocked {
		unknown.Status.Blocked = true
		return unknown
	}
	if age := time.Since(*s.Measured); age >= 15*time.Second || age < 0 ||
		s.LastVerified != nil && s.LastVerified.After(*s.Measured) {
		return unknown
	}
	signal, gaps := s.Freshness, s.Gaps
	s.Freshness, s.Gaps = "unknown", []string{}
	for _, reason := range gaps {
		s.Add(reason)
	}
	if s.Freshness == "incomplete" {
		return s
	}
	if len(gaps) > 0 || s.LagRecords == nil || *s.LagRecords < 0 ||
		(signal != "caught_up" && signal != "lagging") || signal == "caught_up" && *s.LagRecords != 0 {
		return unknown
	}
	s.Freshness = signal
	return s
}
