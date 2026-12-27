package contracts

import (
	"bytes"
	"encoding/json"
	"math/big"
	"os"
	"os/exec"
	"testing"
)

func example(t *testing.T, name string) []byte {
	t.Helper()
	b, err := os.ReadFile("../../../../libs/contracts/events/v1/examples/" + name + ".json")
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func TestCompatibility(t *testing.T) {
	// EV-07. Сериализация в Node выполняется над теми же данными, что проверяет TS.
	input := example(t, "valid")
	cmd := exec.Command("node", "-e", `const bid=JSON.parse(require('node:fs').readFileSync(0,'utf8'));
 bid.aggregateVersion=String(2n**53n+1n);bid.newOptionalField=true;
 bid.data.snapshot.unused=null;process.stdout.write(JSON.stringify(bid));`)
	cmd.Stdin = bytes.NewReader(input)
	b, err := cmd.Output()
	if err != nil {
		t.Fatal(err)
	}
	event, err := Decode(b)
	if err != nil || event.Version != 9007199254740993 || event.Data.AmountMinor != "10500000" || event.Data.Ordinal != 2 {
		t.Fatal(event, err)
	}
	sum, _ := new(big.Int).SetString(event.Data.AmountMinor, 10)
	sum.Mul(sum, big.NewInt(1_000_000_000))
	if sum.String() != "10500000000000000" {
		t.Fatal(sum)
	}
	old := example(t, "prior-version")
	publication, err := Decode(old)
	if err != nil || publication.Data.Snapshot.CurrentMinor != nil {
		t.Fatal(err)
	}
	var absent map[string]any
	if err = json.Unmarshal(old, &absent); err != nil {
		t.Fatal(err)
	}
	delete(absent["data"].(map[string]any)["snapshot"].(map[string]any), "currentMinor")
	missing, _ := json.Marshal(absent)
	for name, data := range map[string][]byte{
		"truncated": input[:len(input)/2],
		"missing":   missing, "private": example(t, "invalid"), "trailing": append(b, '1'),
		"overflow": bytes.ReplaceAll(b, []byte("9007199254740993"), []byte("9223372036854775808")),
		"units":    bytes.ReplaceAll(b, []byte(`"10500000"`), []byte(`10500000`)),
		"utc":      bytes.ReplaceAll(b, []byte(`.000Z`), []byte(`.000+00:00`)),
		"version":  bytes.ReplaceAll(b, []byte(`"schemaVersion":1`), []byte(`"schemaVersion":2`)),
	} {
		if _, err = Decode(data); err == nil {
			t.Errorf("accepted %s", name)
		}
	}
}
