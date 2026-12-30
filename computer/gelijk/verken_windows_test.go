package gelijk

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"golang.org/x/sys/windows"
)

// PROEF, gaat weer weg.
func TestVerken(t *testing.T) {
	zelfNiet = 4
	c := nieuweNep()
	basis := t.TempDir()
	wortel := filepath.Join(basis, "Eigen Cloud")
	buiten := filepath.Join(basis, "buiten")
	os.MkdirAll(buiten, 0o755)
	os.MkdirAll(wortel, 0o755)
	os.WriteFile(filepath.Join(wortel, "bestond.txt"), []byte("was er al"), 0o644)
	kans := func(w string, err error) {
		t.Helper()
		if err != nil {
			var n windows.Errno
			errors.As(err, &n)
			t.Logf("FOUT %s: %v (%d %#x)", w, err, uint32(n), uint32(n))
		} else {
			t.Logf("ok   %s", w)
		}
	}
	zie := func(w, pad string) ding {
		t.Helper()
		d, err := kijk(pad)
		if err != nil {
			t.Logf("     %s: %v", w, err)
			return d
		}
		p, _ := windows.UTF16PtrFromString(pad)
		k, _ := windows.GetFileAttributes(p)
		t.Logf("     %s: %d bytes, mtime %d, inode %x, %+v kenmerken %#x", w, d.grootte, d.mtime/1e6, d.inode, d.cloudstand, k)
		return d
	}
	ps := func(w, s string) string {
		t.Helper()
		b, err := exec.Command("powershell", "-NoProfile", "-Command", s).CombinedOutput()
		t.Logf("ps   %s: %q %v", w, strings.TrimSpace(string(b)), err)
		return string(b)
	}
	l, err := OpenLuik(Keuze{ID: "abc", Pad: wortel}, "1.0", func() Wolk { return c }, func() {})
	kans("OpenLuik", err)
	if err != nil {
		t.FailNow()
	}
	s := l.s.(*windowsSchil)
	t.Log("nieuw", l.Nieuw, aangemeld(wortel))
	m := func(naam, inhoud string) (string, Merk) {
		t.Helper()
		id := c.schrijf(naam, inhoud)
		pad := filepath.Join(wortel, filepath.FromSlash(naam))
		os.MkdirAll(filepath.Dir(pad), 0o755)
		k := merkVan(c.rijen[id])
		kans("maak "+naam, s.maak(pad, k, c.rijen[id].Gewijzigd))
		zie(naam, pad)
		return pad, k
	}
	groot := strings.Repeat("0123456789abcdef", 200_000) + "x"

	t.Log("── lezen")
	a, am := m("a.txt", "hallo")
	b, err := os.ReadFile(a)
	kans("lezen in eigen programma "+string(b), err)
	zie("na lezen", a)
	g, _ := m("groot.bin", groot)
	ps("lezen", `(Get-FileHash -Algorithm SHA256 '`+g+`').Hash; cmd /c type '`+a+`'`)
	t.Log(shaVan(groot))
	zie("na lezen", g)
	e, _ := m("map/deel.bin", groot)
	f, err := os.Open(e)
	kans("open", err)
	if err == nil {
		buf := make([]byte, 10)
		_, err = f.ReadAt(buf, 1_500_000)
		kans("stukje "+string(buf), err)
		f.Close()
	}
	zie("na stukje", e)
	w, err := s.wie(a)
	kans(fmt.Sprintf("wie %+v", w), err)

	t.Log("── wijzigen")
	kans("schrijven", os.WriteFile(a, []byte("hallo daar"), 0o644))
	d := zie("na schrijven", a)
	k := &Knoop{soort: bestand, grootte: d.grootte, mtime: d.mtime, inode: d.inode, cloudstand: d.cloudstand}
	kans("leeg met andere inhoud", s.leeg(context.Background(), a, k, am))
	zie("", a)
	id := c.schrijf("a.txt", "hallo daar")
	am = merkVan(c.rijen[id])
	kans("gelijk", s.vink(a, k, am))
	zie("na gelijk", a)
	kans("leeg", s.leeg(context.Background(), a, k, am))
	d = zie("na leeg", a)
	b, err = os.ReadFile(a)
	kans("lezen "+string(b), err)
	zie("na lezen", a)

	t.Log("── gewoon bestand")
	o := filepath.Join(wortel, "bestond.txt")
	id = c.schrijf("bestond.txt", "was er al")
	d = zie("bestond", o)
	k = &Knoop{soort: bestand, grootte: d.grootte, mtime: d.mtime, inode: d.inode, cloudstand: d.cloudstand}
	kans("leeg in één keer", s.leeg(context.Background(), o, k, merkVan(c.rijen[id])))
	zie("na leeg", o)
	b, err = os.ReadFile(o)
	kans("lezen "+string(b), err)
	kans("link", os.Link(o, filepath.Join(wortel, "link.txt")))
	os.Remove(filepath.Join(wortel, "link.txt"))

	t.Log("── een lege krijgt een andere versie")
	v, _ := m("v.txt", "versie een")
	id = c.schrijf("v.txt", "versie twee, langer")
	d, _ = kijk(v)
	k = &Knoop{soort: bestand, grootte: d.grootte, mtime: d.mtime, inode: d.inode, cloudstand: d.cloudstand}
	b, err = os.ReadFile(v)
	kans("lezen terwijl er een nieuwere is "+string(b), err)
	zie("na lezen", v)
	v2, _ := m("v2.txt", "versie een")
	id = c.schrijf("v2.txt", "versie twee, langer")
	d, _ = kijk(v2)
	k = &Knoop{soort: bestand, grootte: d.grootte, mtime: d.mtime, inode: d.inode, cloudstand: d.cloudstand}
	kans("ververs", s.ververs(v2, k, merkVan(c.rijen[id]), c.rijen[id].Gewijzigd))
	zie("na ververs", v2)
	b, err = os.ReadFile(v2)
	kans("lezen "+string(b), err)

	t.Log("── fouten")
	x, _ := m("weg.txt", "is weg")
	c.gooi(c.vind("weg.txt").ID)
	_, err = os.ReadFile(x)
	kans("lezen van iets dat weg is", err)
	n, _ := m("net.txt", "geen net")
	c.mis = func(string) (error, error) { return errNet, nil }
	_, err = os.ReadFile(n)
	kans("lezen zonder verbinding", err)
	c.mis = func(string) (error, error) { return nil, nil }
	b, err = os.ReadFile(n)
	kans("en daarna "+string(b), err)
	n2, _ := m("half.bin", groot)
	c.mis = func(string) (error, error) { return nil, errNet }
	_, err = os.ReadFile(n2)
	kans("lezen, half", err)
	zie("na half", n2)
	c.mis = nil
	b, err = os.ReadFile(n2)
	kans(fmt.Sprint("en daarna ", string(b) == groot), err)

	t.Log("── verplaatsen")
	r1, _ := m("r1.txt", "verplaats mij")
	kans("binnen", os.Rename(r1, filepath.Join(wortel, "map", "r1.txt")))
	zie("", filepath.Join(wortel, "map", "r1.txt"))
	r2, _ := m("r2.txt", "naar buiten")
	kans("naar buiten", os.Rename(r2, filepath.Join(buiten, "r2.txt")))
	zie("buiten", filepath.Join(buiten, "r2.txt"))
	b, err = os.ReadFile(filepath.Join(buiten, "r2.txt"))
	kans("lezen buiten "+string(b), err)
	m("M/een.txt", "map een")
	m("M/twee.txt", "map twee")
	kans("map naar buiten", os.Rename(filepath.Join(wortel, "M"), filepath.Join(buiten, "M")))
	zie("buiten", filepath.Join(buiten, "M", "een.txt"))
	b, err = os.ReadFile(filepath.Join(buiten, "M", "een.txt"))
	kans("lezen buiten "+string(b), err)
	r3, _ := m("r3.txt", "met cmd")
	m("N/een.txt", "map een")
	m("N/twee.txt", "map twee")
	m("N/diep/drie.txt", "map drie")
	ps("map met cmd", `cmd /c move '`+filepath.Join(wortel, "N")+`' '`+filepath.Join(buiten, "N")+`'`)
	zie("map buiten", filepath.Join(buiten, "N"))
	zie("in map buiten", filepath.Join(buiten, "N", "een.txt"))
	zie("in map buiten", filepath.Join(buiten, "N", "diep", "drie.txt"))
	ps("lezen", `Get-Content '`+filepath.Join(buiten, "N", "een.txt")+`'`)
	zie("in map buiten", filepath.Join(buiten, "N", "een.txt"))
	ps("move", `cmd /c move '`+r3+`' '`+filepath.Join(buiten, "r3.txt")+`'; Get-Content '`+filepath.Join(buiten, "r3.txt")+`'`)
	zie("buiten", filepath.Join(buiten, "r3.txt"))
	r4, _ := m("r4.txt", "prullenbak")
	ps("prullenbak", `Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile('`+r4+`','OnlyErrorDialogs','SendToRecycleBin'); Test-Path '`+r4+`'; (New-Object -ComObject Shell.Application).Namespace(10).Items() | % { $_.Path; $_.Size; Get-Content $_.Path }`)
	r5, _ := m("r5.txt", "kopie")
	ps("kopie", `Copy-Item '`+r5+`' '`+filepath.Join(wortel, "r5b.txt")+`'; Get-Content '`+filepath.Join(wortel, "r5b.txt")+`'`)
	zie("kopie", filepath.Join(wortel, "r5b.txt"))
	zie("origineel", r5)
	r6, _ := m("r6.txt", "ik word vervangen")
	os.WriteFile(filepath.Join(wortel, "nieuw.tmp"), []byte("nieuwe inhoud"), 0o644)
	kans("vervang", vervang(filepath.Join(wortel, "nieuw.tmp"), r6))
	zie("na vervang", r6)
	r7, _ := m("r7.txt", "ik word afgekapt")
	kans("afkappen", os.WriteFile(r7, []byte("kort"), 0o644))
	zie("na afkappen", r7)

	t.Log("── vast en los")
	p1, _ := m("p1.txt", "altijd hier")
	ps("attrib +P", `attrib +P '`+p1+`'; attrib '`+p1+`'`)
	zie("na +P", p1)
	kans("vul", s.vul(context.Background(), p1))
	zie("na vul", p1)
	ps("attrib -P +U", `attrib -P +U '`+p1+`'; attrib '`+p1+`'`)
	d = zie("na +U", p1)
	k = &Knoop{soort: bestand, grootte: d.grootte, mtime: d.mtime, inode: d.inode, cloudstand: d.cloudstand}
	kans("leeg", s.leeg(context.Background(), p1, k, merkVan(*c.vind("p1.txt"))))
	zie("na leeg", p1)
	kans("vast", s.zetPin(p1, pinVast))
	zie("na vast", p1)
	kans("map vast", s.zetPin(filepath.Join(wortel, "map"), pinVast))
	zie("map", filepath.Join(wortel, "map"))
	m("map/inVaste.txt", "in een vaste map")
	os.WriteFile(filepath.Join(wortel, "map", "gewoon.txt"), []byte("x"), 0o644)
	zie("gewoon in een vaste map", filepath.Join(wortel, "map", "gewoon.txt"))

	t.Log("── bezet")
	q, qm := m("q.txt", "bezet")
	os.ReadFile(q)
	qf, _ := os.OpenFile(q, os.O_RDWR, 0)
	d = zie("q", q)
	k = &Knoop{soort: bestand, grootte: d.grootte, mtime: d.mtime, inode: d.inode, cloudstand: d.cloudstand}
	kans("leeg terwijl het open is", s.leeg(context.Background(), q, k, qm))
	qf.Close()
	qr, _ := os.Open(q)
	kans("leeg terwijl iemand leest", s.leeg(context.Background(), q, k, qm))
	qr.Close()
	zie("q", q)

	t.Log("── snelheid")
	begin := time.Now()
	for i := range 2000 {
		s.maak(filepath.Join(wortel, fmt.Sprintf("veel%d.bin", i)), Merk{ID: 1, Sha: shaVan("x"), Grootte: 50 << 20}, 1_700_000_000_000)
	}
	t.Log("2000 lege van 50 MB in", time.Since(begin))
	begin = time.Now()
	dd, _ := leesMap(wortel)
	t.Log(len(dd), "lezen in", time.Since(begin))
	begin = time.Now()
	for i := range 2000 {
		s.wie(filepath.Join(wortel, fmt.Sprintf("veel%d.bin", i)))
	}
	t.Log("2000 keer wie in", time.Since(begin))

	t.Log("── dicht")
	z, _ := m("z.txt", "zonder programma")
	z2, _ := m("z2.txt", "geopend")
	os.ReadFile(z2)
	l.Sluit()
	_, err = os.ReadFile(z)
	kans("lezen zonder programma", err)
	zie("z", z)
	kans("verplaatsen zonder programma", os.Rename(z, filepath.Join(wortel, "z3.txt")))
	kans("naar buiten zonder programma", os.Rename(filepath.Join(wortel, "z3.txt"), filepath.Join(buiten, "z3.txt")))
	zie("z3 buiten", filepath.Join(buiten, "z3.txt"))
	_, err = os.ReadFile(filepath.Join(buiten, "z3.txt"))
	kans("lezen buiten", err)
	kans("weg zonder programma", os.Remove(filepath.Join(buiten, "z3.txt")))
	l, err = OpenLuik(Keuze{ID: "abc", Pad: wortel}, "1.1", func() Wolk { return c }, func() {})
	kans("opnieuw open", err)
	t.Log("nieuw", l.Nieuw)
	b, err = os.ReadFile(r1)
	l.Sluit()
	begin = time.Now()
	kans("MaakGewoon", MaakGewoon(wortel))
	t.Log("in", time.Since(begin))
	zie("z2", z2)
	dd, _ = leesMap(wortel)
	for i, d := range dd {
		if i < 40 {
			t.Logf("over %+v", d)
		}
	}
	kans("nog een keer", MaakGewoon(wortel))
}

// PROEF: na een wijziging hier en leegmaken opnieuw openen, en een bestand vinden aan zijn nummer.
func TestVerkenKort(t *testing.T) {
	zelfNiet = 4
	c := nieuweNep()
	wortel := filepath.Join(t.TempDir(), "Eigen Cloud")
	os.MkdirAll(wortel, 0o755)
	l, err := OpenLuik(Keuze{ID: "abc", Pad: wortel}, "1.0", func() Wolk { return c }, func() {})
	if err != nil {
		t.Fatal(err)
	}
	s := l.s
	for i, hoe := range []string{"kort→lang", "lang→kort"} {
		a, b := "hallo", "hallo daar, langer"
		if i == 1 {
			a, b = b, a
		}
		naam := fmt.Sprintf("%d.txt", i)
		pad := filepath.Join(wortel, naam)
		r := c.rijen[c.schrijf(naam, a)]
		t.Log(hoe, s.maak(pad, merkVan(r), r.Gewijzigd))
		os.ReadFile(pad)
		os.WriteFile(pad, []byte(b), 0o644)
		r = c.rijen[c.schrijf(naam, b)]
		d, _ := kijk(pad)
		n := &Knoop{soort: bestand, grootte: d.grootte, mtime: d.mtime, inode: d.inode, cloudstand: d.cloudstand}
		t.Log(s.vink(pad, n, merkVan(r)))
		d, _ = kijk(pad)
		n = &Knoop{soort: bestand, grootte: d.grootte, mtime: d.mtime, inode: d.inode, cloudstand: d.cloudstand}
		t.Log(s.leeg(context.Background(), pad, n, merkVan(r)))
		x, err := os.ReadFile(pad)
		t.Logf("%q %v", x, err)
	}
	l.Sluit()
	MaakGewoon(wortel)
}
