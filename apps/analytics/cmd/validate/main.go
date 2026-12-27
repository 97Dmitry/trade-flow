// validate checks NDJSON exports without logging payloads.
package main

import (
	"bufio"
	"fmt"
	"os"

	"tradeflow.local/analytics/internal/contracts"
)

func main() {
	s := bufio.NewScanner(os.Stdin)
	s.Buffer(nil, 1<<20)
	n := 0
	for s.Scan() {
		if _, err := contracts.Decode(s.Bytes()); err != nil {
			fmt.Fprintln(os.Stderr, "INVALID_EVENT", n+1)
			os.Exit(1)
		}
		n++
	}
	if s.Err() != nil || n == 0 {
		fmt.Fprintln(os.Stderr, "INVALID_EXPORT")
		os.Exit(1)
	}
	fmt.Println("events:", n)
}
