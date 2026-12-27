package migrations

import (
	"crypto/sha256"
	"fmt"
	"testing"
)

func TestReformattedMigrationsKeepTheirOriginalIdentity(t *testing.T) {
	for name, original := range map[string]string{
		"0001_events.sql":          "8d08300009c92b7811bb9be37c0f51d77a5c54bd903207acd2b0741178ff6138",
		"0002_canonical_views.sql": "4c2cb254337818e36ec58024ddc5f863e457a55c1af4664542d1fb0d40e94208",
	} {
		body, err := files.ReadFile(name)
		if err != nil {
			t.Fatal(err)
		}
		if digest(name, body) != original {
			t.Fatalf("incompatible migration %s", name)
		}
		changed := append(body, []byte("\n-- changed\n")...)
		if digest(name, changed) == original || digest(name, changed) != fmt.Sprintf("%x", sha256.Sum256(changed)) {
			t.Fatal("another edit was accepted as the original migration")
		}
		if digest("different.sql", body) != fmt.Sprintf("%x", sha256.Sum256(body)) {
			t.Fatal("compatibility must be bound to the original name")
		}
	}
}
