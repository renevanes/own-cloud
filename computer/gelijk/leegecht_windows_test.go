package gelijk

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"
	"unicode/utf16"
	"unsafe"

	"golang.org/x/sys/windows"
)

// Op Windows doen de proeven het met het echte werk.
func proefLuik(k Keuze, w Wolk) (*Luik, error) {
	return OpenLuik(k, Bord{"Eigen Cloud", "1.0", `%SystemRoot%\system32\imageres.dll,-1043`}, func() Wolk { return w }, func() {})
}
func geschreven(string) {}

// elders laat een ander programma iets doen. Dat is het echte werk: wijzelf mogen een leeg bestand niet eens lezen. Het is deze proef zelf,
// nog een keer gestart; PowerShell deed er op de machines van GitHub twintig seconden over om te beginnen.
func elders(t *testing.T, wat ...string) string {
	t.Helper()
	s, err := probeerElders(wat...)
	if err != nil {
		t.Fatalf("%v: %v %s", wat, err, s)
	}
	return s
}
func probeerElders(wat ...string) (string, error) {
	c := exec.Command(os.Args[0], wat...)
	c.Env = append(os.Environ(), "PROEF_ELDERS=1")
	b, err := c.CombinedOutput()
	return string(b), err
}
func init() {
	if os.Getenv("PROEF_ELDERS") == "" {
		return
	}
	err := errors.New("onbekend")
	switch a := os.Args[1:]; a[0] {
	case "lees":
		var b []byte
		b, err = os.ReadFile(a[1])
		os.Stdout.Write(b)
	case "schrijf":
		err = os.WriteFile(a[1], []byte(a[2]), 0o644)
	case "verplaats":
		err = os.Rename(a[1], filepath.Join(a[2], filepath.Base(a[1])))
	case "prullenbak": // wat Verkenner doet bij Delete
		van := append(utf16.Encode([]rune(a[1])), 0, 0)
		o := struct {
			venster   uintptr
			doe       uint32
			van, naar *uint16
			hoe       uint16
			gestopt   int32
			namen     uintptr
			titel     *uint16
		}{doe: 3, van: &van[0], hoe: 0x40 | 0x10 | 0x4 | 0x400}
		err = nil
		if r, _, _ := windows.NewLazySystemDLL("shell32.dll").NewProc("SHFileOperationW").Call(uintptr(unsafe.Pointer(&o))); r != 0 || o.gestopt != 0 {
			err = fmt.Errorf("prullenbak: %d %d", r, o.gestopt)
		}
	}
	if err != nil {
		fmt.Fprint(os.Stderr, err)
		os.Exit(1)
	}
	os.Exit(0)
}
func kenmerk(t *testing.T, a ...string) {
	t.Helper()
	if b, err := exec.Command("attrib", a...).CombinedOutput(); err != nil {
		t.Fatalf("attrib %v: %v %s", a, err, b)
	}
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
	lees := func(rel string) string { t.Helper(); return elders(t, "lees", x.naar(rel)) }
	if _, err := os.ReadFile(x.naar("brief.txt")); err == nil {
		t.Fatal("zelf horen we een leeg bestand niet te lezen")
	}
	klaar("zelf lezen mag niet")
	for _, fout := range []error{nee(500, nil), errors.New("geen verbinding")} {
		x.c.mis = func(string) (error, error) { return fout, nil }
		if s, err := probeerElders("lees", x.naar("brief.txt")); err == nil {
			t.Fatalf("dat kan niet: %q", s)
		} else {
			t.Log(s)
		}
	}
	x.c.mis = nil
	klaar("zonder cloud is het een fout")
	if s := lees("brief.txt"); s != "inhoud van brief.txt" {
		t.Fatalf("geopend: %q", s)
	}
	klaar("geopend")
	x.gelijk()
	leeg(false, "brief.txt")

	// Bewerken, en daarna weer leeg: het is dan de nieuwe versie die binnenkomt, ook al is die langer.
	elders(t, "schrijf", x.naar("brief.txt"), "een heel stuk langer dan wat er eerst in stond")
	x.gelijk()
	x.p.Kies(0, Vrijmaken)
	x.gelijk()
	leeg(true, "brief.txt")
	if s := lees("brief.txt"); s != "een heel stuk langer dan wat er eerst in stond" {
		t.Fatalf("na het bewerken: %q", s)
	}

	klaar("bewerkt, leeggemaakt en weer geopend")

	// Wat iemand in Verkenner kiest zijn kenmerken: P is altijd hier, U is ruimte vrijmaken.
	kenmerk(t, "+P", "-U", x.naar("Map"), "/D")
	x.gelijk()
	leeg(false, "Map/a.txt", "Map/b.txt")
	x.p.Kies(0, Vrijmaken)
	x.gelijk()
	leeg(false, "Map/a.txt")
	for _, n := range []string{"Map", "Map/a.txt", "Map/b.txt"} {
		kenmerk(t, "-P", "+U", x.naar(n), "/D")
	}
	x.gelijk()
	leeg(true, "Map/a.txt", "Map/b.txt")

	// Altijd hier, en voor de inhoud binnen is komt er in de cloud al een nieuwe versie.
	kenmerk(t, "+P", x.naar("Map/b.txt"))
	x.c.schrijf("Map/b.txt", "een nieuwe versie van b")
	x.gelijk()
	leeg(false, "Map/b.txt")
	if s := lees("Map/b.txt"); s != "een nieuwe versie van b" {
		t.Fatalf("altijd hier: %q", s)
	}

	klaar("altijd hier, en weer niet")

	// Uit de map halen: daar hoort alles compleet aan te komen, en pas dan gaat het in de cloud weg.
	buiten := t.TempDir()
	elders(t, "verplaats", x.naar("los eruit.txt"), buiten)
	elders(t, "verplaats", x.naar("Uit"), buiten)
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
	elders(t, "prullenbak", x.naar("bin.txt"))
	elders(t, "prullenbak", x.naar("Binmap"))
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
