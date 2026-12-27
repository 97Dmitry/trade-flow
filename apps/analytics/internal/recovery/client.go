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
	Freshness    string     `json:"freshness"`
	LastVerified *time.Time `json:"lastVerifiedAt"`
	Measured     *time.Time `json:"measuredAt"`
	Gaps         []string   `json:"gaps"`
}
type measurement struct {
	Status
	LagRecords *float64 `json:"lagRecords,string"`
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
	if c.Post(ctx, "status", struct{}{}, &s) == nil && s.Measured != nil && time.Since(*s.Measured) < 15*time.Second {
		switch s.Freshness {
		case "lagging", "incomplete", "caught_up":
			return s
		}
	}
	return measurement{Status: Status{Freshness: "unknown", Gaps: []string{"TELEMETRY_UNAVAILABLE"}}}
}
