package gelijk

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"golang.org/x/sys/windows"
)

// Op Windows doen de proeven het met het echte werk.
func proefLuik(k Keuze, w Wolk) (*Luik, error) {
	return OpenLuik(k, Bord{"Eigen Cloud", "1.0", `%SystemRoot%\system32\imageres.dll,-1043`}, func() Wolk { return w }, func() {})
}
func geschreven(string) {}

// elders laat een ander programma iets doen. Dat is het echte werk: wijzelf mogen een leeg bestand niet eens lezen.
func elders(t *testing.T, opdracht string, a ...any) string {
	t.Helper()
	c := exec.Command("powershell", "-NoProfile", "-NonInteractive", "-Command", "$ErrorActionPreference='Stop'; "+fmt.Sprintf(opdracht, a...))
	b, err := c.CombinedOutput()
	if err != nil {
		t.Fatalf("%s: %v %s", c.Args[4], err, b)
	}
	return strings.TrimSpace(string(b))
}
func schijfruimte(t *testing.T, pad string) (n uint64) {
	if err := windows.GetDiskFreeSpaceEx(tekst(pad), &n, nil, nil); err != nil {
		t.Fatal(err)
	}
	return n
}

func TestEchtOpenen(t *testing.T) {
	x := nieuweProef(t)
	toen := time.Now()
	klaar := func(wat string) { t.Logf("%6d ms %s", time.Since(toen).Milliseconds(), wat); toen = time.Now() }
	for _, n := range []string{"brief.txt", "Uit/een.txt", "Uit/diep/twee.txt", "los eruit.txt", "Map/a.txt", "Map/b.txt", "bin.txt", "Binmap/c.txt", "blijft.txt"} {
		x.c.schrijf(n, "inhoud van "+n)
	}
	x.maakLicht()
	x.gelijk()
	leeg := func(wil bool, namen ...string) {
		t.Helper()
		for _, n := range namen {
			if x.isLeeg(n) != wil {
				t.Fatalf("%s: leeg hoort %v te zijn", n, wil)
			}
		}
	}
	leeg(true, "brief.txt", "Uit/diep/twee.txt", "Map/a.txt")
	klaar("alles staat er leeg")
	lees := func(rel string) string { t.Helper(); return elders(t, "[IO.File]::ReadAllText('%s')", x.naar(rel)) }
	if _, err := os.ReadFile(x.naar("brief.txt")); err == nil {
		t.Fatal("zelf horen we een leeg bestand niet te lezen")
	}
	klaar("zelf lezen mag niet")
	x.c.mis = func(string) (error, error) { return nee(500, nil), nil }
	elders(t, "try { [IO.File]::ReadAllText('%s'); throw 'dat kan niet' } catch [IO.IOException] { 'fout' }", x.naar("brief.txt"))
	x.c.mis = nil
	klaar("zonder cloud is het een fout")
	if s := lees("brief.txt"); s != "inhoud van brief.txt" {
		t.Fatalf("geopend: %q", s)
	}
	klaar("geopend")
	x.gelijk()
	leeg(false, "brief.txt")

	// Bewerken, en daarna weer leeg: het is dan de nieuwe versie die binnenkomt, ook al is die langer.
	elders(t, "[IO.File]::WriteAllText('%s', 'een heel stuk langer dan wat er eerst in stond')", x.naar("brief.txt"))
	x.gelijk()
	x.p.Kies(0, Vrijmaken)
	x.gelijk()
	leeg(true, "brief.txt")
	if s := lees("brief.txt"); s != "een heel stuk langer dan wat er eerst in stond" {
		t.Fatalf("na het bewerken: %q", s)
	}

	klaar("bewerkt, leeggemaakt en weer geopend")

	// Wat iemand in Verkenner kiest zijn kenmerken: P is altijd hier, U is ruimte vrijmaken.
	elders(t, "attrib +P -U '%s' /D", x.naar("Map"))
	x.gelijk()
	leeg(false, "Map/a.txt", "Map/b.txt")
	x.p.Kies(0, Vrijmaken)
	x.gelijk()
	leeg(false, "Map/a.txt")
	elders(t, "attrib -P +U '%s' /D; attrib -P +U '%s'; attrib -P +U '%s'", x.naar("Map"), x.naar("Map/a.txt"), x.naar("Map/b.txt"))
	x.gelijk()
	leeg(true, "Map/a.txt", "Map/b.txt")

	klaar("altijd hier, en weer niet")

	// Uit de map halen: daar hoort alles compleet aan te komen, en pas dan gaat het in de cloud weg.
	buiten := t.TempDir()
	elders(t, "Move-Item '%s' '%s'; Move-Item '%s' '%s'", x.naar("los eruit.txt"), buiten, x.naar("Uit"), buiten)
	klaar("verplaatst door een ander")
	x.gelijk()
	klaar("daarna gelijk")
	for _, n := range []string{"los eruit.txt", "Uit/een.txt", "Uit/diep/twee.txt"} {
		if b, err := os.ReadFile(filepath.Join(buiten, filepath.FromSlash(n))); err != nil || string(b) != "inhoud van "+n {
			t.Fatalf("buiten de map: %s %q %v", n, b, err)
		}
		if x.c.vind(n) != nil {
			t.Fatalf("%s hoort in de cloud weg te zijn", n)
		}
	}
	// Naar de prullenbak van Windows, zoals Verkenner dat doet.
	elders(t, "Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile('%s', 'OnlyErrorDialogs', 'SendToRecycleBin'); [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory('%s', 'OnlyErrorDialogs', 'SendToRecycleBin')", x.naar("bin.txt"), x.naar("Binmap"))
	klaar("naar de prullenbak")
	x.gelijk()
	klaar("daarna gelijk")
	if x.c.vind("bin.txt") != nil || x.c.vind("Binmap") != nil {
		t.Fatal("weggegooid hoort weg te zijn")
	}

	// Niet meer bij een cloud: wat er stond blijft, wat leeg was gaat weg, en in de cloud verandert niets.
	if s := lees("brief.txt"); len(s) != 46 {
		t.Fatalf("%q", s)
	}
	x.valUit()
	x.luik.Sluit()
	klaar("luik dicht")
	x.doe(MaakGewoon(x.k))
	klaar("gewone map")
	if b, err := os.ReadFile(x.naar("brief.txt")); err != nil || len(b) != 46 {
		t.Fatalf("%q %v", b, err)
	}
	if _, err := os.Stat(x.naar("blijft.txt")); err == nil {
		t.Fatal("een leeg bestand hoort weg te zijn")
	}
	was := len(x.c.plat())
	x.open()
	x.gelijk()
	klaar("opnieuw begonnen")
	leeg(true, "blijft.txt")
	if len(x.c.plat()) != was {
		t.Fatal("in de cloud mag er niets weg zijn")
	}
}

func TestHonderdGigabyte(t *testing.T) {
	x := nieuweProef(t)
	for i := range 2000 {
		id := x.c.schrijf(fmt.Sprintf("Films %d/deel %d.mp4", i%20, i), fmt.Sprint(i))
		r := x.c.rijen[id]
		r.Grootte = 50_000_000
		x.c.rijen[id] = r
	}
	x.maakLicht()
	voor := schijfruimte(t, x.pad)
	for range 5 {
		x.doe(x.ronde())
	}
	if s := x.p.Toestand(); s.Leeg != 2000 || s.LeegBytes != 100_000_000_000 || !s.Gelijk {
		t.Fatalf("%+v", s)
	}
	if d, err := os.Stat(x.naar("Films 3/deel 3.mp4")); err != nil || d.Size() != 50_000_000 {
		t.Fatal(d, err)
	}
	if na := schijfruimte(t, x.pad); na+50_000_000 < voor {
		t.Fatalf("100 GB zichtbaar kost %d MB", (voor-na)/1e6)
	}
}
