package gelijk

import (
	"os"
	"runtime"
	"testing"
)

// Kende het systeem de map niet meer, dan zijn de lege bestanden weg zonder dat iemand ze weggooide.
func TestNietMeerLeeg(t *testing.T) {
	if runtime.GOOS != "linux" {
		t.Skip("op Windows doet TestEchtOpenen dit met het echte werk")
	}
	x := nieuweProef(t)
	x.c.schrijf("Map/leeg.txt", "een")
	x.c.schrijf("vol.txt", "twee")
	x.maakLicht()
	x.gelijk()
	if s, err := x.lees("vol.txt"); s != "twee" || err != nil {
		t.Fatal(s, err)
	}
	x.gelijk()
	if !x.isLeeg("Map/leeg.txt") || x.isLeeg("vol.txt") {
		t.Fatal("alleen wat iemand opende hoort hier te staan")
	}
	x.valUit()
	x.doe(zetNieuw(x.k))
	x.doe(os.Remove(x.naar("Map/leeg.txt")))
	x.doe(os.Remove(x.naar("vol.txt"))) // dit gooide iemand echt weg
	x.open()
	x.gelijk()
	if !x.isLeeg("Map/leeg.txt") || x.c.vind("Map/leeg.txt") == nil {
		t.Fatal("een leeg bestand hoort terug te komen")
	}
	if x.c.vind("vol.txt") != nil {
		t.Fatal("wat hier echt stond en weg is hoort in de cloud naar de prullenbak te gaan")
	}
	if _, err := os.Lstat(x.p.eigen(nieuwBij)); err == nil {
		t.Fatal("dat hoort maar één keer")
	}
	// Daarna is weggooien weer gewoon weggooien.
	x.doe(os.Remove(x.naar("Map/leeg.txt")))
	x.gelijk()
	if x.c.vind("Map/leeg.txt") != nil {
		t.Fatal("nu gooide iemand het echt weg")
	}
}
