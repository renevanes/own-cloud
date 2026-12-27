//go:build proef

package bijwerken

import "os"

// Alleen in een bouw voor de proef (go build -tags proef): een eigen plek en een eigen certificaat voor nieuwe versies.
func init() {
	if p := os.Getenv("PROEF_CERTIFICAAT"); p != "" {
		certificaat, _ = os.ReadFile(p)
	}
	proefBron = os.Getenv("PROEF_VERSIES")
}
