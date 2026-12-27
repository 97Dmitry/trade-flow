package analytics

import "testing"

func TestPercent(t *testing.T) {
	for _, x := range []struct {
		n, d uint64
		want float64
	}{{1, 3, 33.33}, {2, 3, 66.67}, {0, 1, 0}, {1, 32, 3.13}, {MaxCount, MaxCount, 100}} {
		if v := Percent(x.n, x.d); v == nil || *v != x.want {
			t.Error(x)
		}
	}
	if Percent(0, 0) != nil {
		t.Error("undefined ratio")
	}
	if Percent(2, 1) != nil {
		t.Error("a missing participant must not produce 200%")
	}
}
