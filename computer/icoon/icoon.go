// Package icoon heeft de plaatjes voor bij de klok (scripts/computer-iconen.ts maakt ze).
package icoon

import (
	"embed"
	"runtime"
)

//go:embed *.png *.ico
var alles embed.FS

// Geef het plaatje bij: goed, bezig, pauze, let_op of weg.
func Geef(naam string) []byte {
	soort := ".png"
	if runtime.GOOS == "windows" {
		soort = ".ico"
	}
	b, _ := alles.ReadFile(naam + soort)
	return b
}
