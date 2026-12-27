package httpapi

import (
	"github.com/golang-jwt/jwt/v5"
	"testing"
	"time"
)

func TestContext(t *testing.T) {
	key := []byte("a-test-only-key-longer-than-32-bytes")
	now := time.Now().Unix()
	id := "bc7d611e-77a5-49ed-b3bc-c7b7511e68cc"
	for _, tc := range []struct {
		field string
		value any
	}{
		{"", nil}, {"aud", "another-service"}, {"iss", "browser"}, {"operation", "activity"}, {"org", ""}, {"sub", ""},
		{"generation", "g0002"}, {"exp", now + 180}, {"exp", now - 1}, {"iat", nil},
	} {
		claims := jwt.MapClaims{"iss": "tradeflow-api", "sub": id, "aud": "analytics", "generation": "g0001", "org": id,
			"operation": "summary", "iat": now, "exp": now + 12}
		if tc.field != "" {
			claims[tc.field] = tc.value
		}
		token, err := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString(key)
		if err != nil {
			t.Fatal(err)
		}
		org, ok := authorized("Bearer "+token, key, "summary", "g0001")
		if ok != (tc.field == "") || ok && org != id {
			t.Fatalf("scope: %s", tc.field)
		}
	}
}
