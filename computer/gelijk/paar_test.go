package gelijk

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"math/rand/v2"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"

	"eigencloud/computer/cloud"
)

type proef struct {
	t       testing.TB
	c       *nep
	p       *Paar
	k       Keuze
	pad     string
	staat   string
	klok    time.Time
	regels  Regels
	stap    int64
	vouwt   bool
	venster bool
	luik    *Luik
}

func nieuweProef(t testing.TB) *proef {
	dir := t.TempDir()
	if d, err := os.MkdirTemp("/dev/shm", "gelijk"); err == nil {
		dir = d
		t.Cleanup(func() { os.RemoveAll(d) })
	}
	x := &proef{t: t, c: nieuweNep(), pad: filepath.Join(dir, "map"), staat: filepath.Join(dir, "staat"), klok: time.Now(), regels: Regels{Bewaar: 30, Computer: "Laptop"}}
	x.venster, x.vouwt = runtime.GOOS == "windows", runtime.GOOS != "linux"
	x.k = Keuze{Pad: x.pad}
	if err := Maak(&x.k); err != nil {
		t.Fatal(err)
	}
	x.open()
	t.Cleanup(func() {
		x.valUit()
		if x.luik != nil {
			x.luik.Sluit()
			MaakGewoon(x.k)
		}
	})
	return x
}

// maakLicht: van nu af komt de inhoud pas als iemand een bestand opent.
func (x *proef) maakLicht() {
	x.t.Helper()
	if runtime.GOOS == "darwin" {
		x.t.Skip("kan hier niet")
	}
	x.k = x.p.Keuze
	x.k.Licht = true
	x.valUit()
	x.doe(Maak(&x.k))
	x.open()
}

// valUit laat het geheugen los zonder iets op te schrijven, zoals een computer die uitvalt.
func (x *proef) valUit() {
	if x.p != nil && x.p.g.f != nil {
		x.p.g.f.Close()
	}
}
func (x *proef) open() {
	x.valUit()
	if x.k.Licht {
		if x.luik != nil {
			x.luik.Sluit()
		}
		l, err := proefLuik(x.k, x.c)
		if err != nil {
			x.t.Fatal(err)
		}
		x.luik = l
	}
	p, err := Open(x.k, x.staat, x.c, func() Regels { return x.regels }, x.luik)
	if err != nil {
		x.t.Fatal(err)
	}
	p.nu = func() time.Time { return x.klok }
	x.p = p
	if x.venster {
		p.systeem = "windows"
	}
	if x.vouwt {
		p.onzeMap()
		p.vouwt = true
	}
}

// ronde doet een ronde en daarna al het werk dat eruit komt.
func (x *proef) ronde() error {
	x.klok = x.klok.Add(3 * time.Second)
	_, err := x.p.Ronde(context.Background())
	for t := x.p.neem(false); t != nil; t = x.p.neem(false) {
		x.p.lever(x.p.voerUit(context.Background(), t))
	}
	return err
}
func (x *proef) gelijk() {
	x.t.Helper()
	for i, goed := 0, 0; ; i++ {
		x.klok = x.klok.Add(10 * time.Second)
		err := x.ronde()
		for _, m := range x.p.Toestand().Missers {
			if m.Code == "leeg" { // de inhoud was alleen nog in de cloud en is daar weg; iemand ruimt het zelf op
				os.Remove(x.naar(m.Pad))
			}
		}
		if x.p.Toestand().Gelijk && err == nil {
			if goed++; goed == 2 {
				break
			}
		} else {
			goed = 0
		}
		if i > 80 {
			x.t.Fatalf("wordt niet gelijk: %v %+v\nhier   %q\nwolk   %q", err, x.p.Toestand(), sleutels(x.hier()), sleutels(x.c.plat()))
		}
	}
	a, b := x.hier(), x.wolkHier()
	if !maps.Equal(a, b) {
		for _, e := range opNummer(x.p.g.alles) {
			x.t.Logf("geheugen %+v", *e)
		}
		for _, r := range x.c.boom(0).Alles() {
			x.t.Logf("cloud %+v", r)
		}
		for k, m := range x.p.mis {
			x.t.Logf("misser %s %+v", k, *m)
		}
		x.t.Fatalf("niet gelijk\nhier   %q\nwolk   %q", a, b)
	}
}

// Wat er in de cloud staat, met de namen zoals ze hier horen.
func (x *proef) wolkHier() map[string]string {
	uit := map[string]string{}
	var loop func(int64, string)
	loop = func(id int64, voor string) {
		for _, r := range x.c.kinderen(id) {
			if Negeer(r.Naam) || slices.Contains(x.p.Zonder, r.ID) {
				continue
			}
			naam := r.Naam
			if e := x.p.g.alles[r.ID]; e != nil {
				naam = e.Lokaal
			} else {
				naam = "?" + naam
			}
			if r.Map {
				uit[voor+naam+"/"] = ""
				loop(r.ID, voor+naam+"/")
			} else {
				uit[voor+naam] = x.c.inhoud[r.Sha]
			}
		}
	}
	loop(0, "")
	return uit
}
func (x *proef) hier() map[string]string {
	uit := map[string]string{}
	filepath.WalkDir(x.pad, func(pad string, d fs.DirEntry, err error) error {
		if err != nil || pad == x.pad {
			return err
		}
		if Negeer(d.Name()) {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		rel, _ := filepath.Rel(x.pad, pad)
		rel = filepath.ToSlash(rel)
		if d.IsDir() {
			uit[rel+"/"] = ""
		} else if s, ok := x.leeg(pad); ok {
			uit[rel] = s
		} else if b, err := os.ReadFile(pad); err == nil {
			uit[rel] = string(b)
		}
		return nil
	})
	return uit
}

// leeg geeft wat iemand te zien krijgt die een leeg bestand opent. De cloud moet precies dit bestand nog hebben.
func (x *proef) leeg(pad string) (string, bool) {
	if x.p.s == nil {
		return "", false
	}
	d, err := x.p.kijk(pad)
	if err != nil || !d.leeg {
		return "", false
	}
	m, err := x.p.s.wie(pad)
	if r, ok := x.c.rijen[m.ID]; err == nil && ok && r.Gemaakt == m.Gemaakt {
		if d.grootte != m.Grootte {
			return "verkeerde grootte", true
		}
		return x.c.inhoud[m.Sha], true
	}
	return "leeg en kwijt", true
}
func (x *proef) isLeeg(rel string) bool {
	d, err := x.p.kijk(x.naar(rel))
	return err == nil && d.leeg
}

// lees opent een bestand zoals een ander programma dat doet.
func (x *proef) lees(rel string) (string, error) {
	if x.p.s != nil {
		if err := x.p.s.vul(context.Background(), x.naar(rel)); err != nil {
			return "", err
		}
	}
	b, err := os.ReadFile(x.naar(rel))
	return string(b), err
}
func (x *proef) schrijf(rel, s string) {
	pad := filepath.Join(x.pad, filepath.FromSlash(rel))
	os.MkdirAll(filepath.Dir(pad), 0o755)
	if x.isLeeg(rel) {
		x.lees(rel)
	}
	err := os.WriteFile(pad, []byte(s), 0o644)
	if err != nil { // Windows: de inhoud kan er niet bij, dus erin schrijven gaat niet. Een nieuw bestand op die plek wel.
		os.Remove(pad)
		err = os.WriteFile(pad, []byte(s), 0o644)
	}
	if err != nil {
		x.t.Fatal(err)
	}
	geschreven(pad)
	x.stempel(pad)
}
func (x *proef) stempel(pad string) {
	x.stap++
	d := x.klok.Add(time.Duration(x.stap))
	os.Chtimes(pad, d, d)
}
func (x *proef) is(wil map[string]string) {
	x.t.Helper()
	if h := x.hier(); !maps.Equal(h, wil) {
		x.t.Fatalf("hier staat %q, verwacht %q", h, wil)
	}
}
func (x *proef) doe(err error) {
	x.t.Helper()
	if err != nil {
		x.t.Fatal(err)
	}
}
func (x *proef) naar(rel string) string { return filepath.Join(x.pad, filepath.FromSlash(rel)) }

func TestHeenEnTerug(t *testing.T) {
	x := nieuweProef(t)
	x.c.schrijf("Werk/plan.txt", "een")
	x.c.schrijf("los.txt", "twee")
	x.c.schrijf("Leeg/", "")
	x.schrijf("Foto's/zee.jpg", "blauw")
	x.schrijf("Werk/hier.txt", "van de laptop")
	x.schrijf("~$plan.docx", "slot van Word")
	x.gelijk()
	wil := map[string]string{"Werk/": "", "Werk/plan.txt": "een", "Werk/hier.txt": "van de laptop", "los.txt": "twee", "Leeg/": "", "Foto's/": "", "Foto's/zee.jpg": "blauw"}
	x.is(wil)
	id := x.c.vind("Werk/plan.txt").ID
	d, _ := os.Stat(x.naar("Werk/plan.txt"))
	if d.ModTime().UnixMilli() != x.c.rijen[id].Gewijzigd {
		t.Fatal("de datum hoort mee te komen")
	}
	// Wijzigen, hernoemen en verplaatsen houden hetzelfde nummer: gedeelde links en vorige versies blijven werken.
	x.schrijf("Werk/plan.txt", "een, beter")
	x.gelijk()
	x.doe(os.Rename(x.naar("Werk/plan.txt"), x.naar("Leeg/plan van aanpak.txt")))
	x.doe(os.Rename(x.naar("Werk"), x.naar("Oud werk")))
	n := x.c.verstuurd
	x.gelijk()
	if r := x.c.vind("Leeg/plan van aanpak.txt"); r == nil || r.ID != id || x.c.verstuurd != n || x.c.vind("Oud werk/hier.txt") == nil {
		t.Fatalf("verplaatsen hoort geen nieuw bestand te zijn: %q", sleutels(x.c.plat()))
	}
	// En de andere kant op.
	x.c.Verplaats(context.Background(), id, 0, "Plan.txt")
	x.c.schrijf("Oud werk/hier.txt", "in de cloud bewerkt")
	x.gelijk()
	if h := x.hier(); h["Plan.txt"] != "een, beter" || h["Oud werk/hier.txt"] != "in de cloud bewerkt" {
		t.Fatalf("%q", h)
	}
	x.doe(os.RemoveAll(x.naar("Oud werk")))
	x.c.gooi(x.c.vind("los.txt").ID)
	x.gelijk()
	x.is(map[string]string{"Plan.txt": "een, beter", "Leeg/": "", "Foto's/": "", "Foto's/zee.jpg": "blauw"})
	if b, err := os.ReadFile(x.naar(".eigencloud/weg/" + x.klok.Format("2006-01-02") + "/los.txt")); err != nil || string(b) != "twee" {
		t.Fatal("wat hier weggaat hoort nog een maand te bewaren", err)
	}
	if x.c.weg != 1 {
		t.Fatalf("een map gaat in één keer weg, niet in %d", x.c.weg)
	}
}

func TestBotsing(t *testing.T) {
	x := nieuweProef(t)
	x.schrijf("a.txt", "begin")
	x.gelijk()
	x.schrijf("a.txt", "van hier")
	x.c.schrijf("a.txt", "van daar")
	x.gelijk()
	h := x.hier()
	if len(h) != 2 || h["a.txt"] != "van daar" || h["a (andere versie van Laptop "+x.klok.Format("2006-01-02")+").txt"] != "van hier" {
		t.Fatalf("beide versies horen te blijven: %q", h)
	}
	// Dezelfde wijziging aan beide kanten is geen botsing.
	x.schrijf("a.txt", "samen")
	x.c.schrijf("a.txt", "samen")
	x.gelijk()
	if h := x.hier(); len(h) != 2 || h["a.txt"] != "samen" {
		t.Fatalf("%q", h)
	}
	// Wijzigen wint van weggooien, aan beide kanten.
	x.schrijf("b.txt", "b")
	x.schrijf("c/d.txt", "d")
	x.schrijf("c/e.txt", "e")
	x.gelijk()
	x.doe(os.Remove(x.naar("b.txt")))
	x.c.schrijf("b.txt", "b, nog nodig")
	x.schrijf("c/d.txt", "d, nog nodig")
	x.c.gooi(x.c.vind("c").ID)
	x.gelijk()
	h = x.hier()
	if h["b.txt"] != "b, nog nodig" || h["c/d.txt"] != "d, nog nodig" || h["c/e.txt"] != "" {
		t.Fatalf("%q", h)
	}
	if _, ok := h["c/e.txt"]; ok {
		t.Fatal("wat niet veranderde mag weg")
	}
}

// Veel bestanden krijgen ineens een andere inhoud: eerst vragen, aan beide kanten. Dan blijft er altijd een goede over.
func TestRemAnders(t *testing.T) {
	x := nieuweProef(t)
	x.regels.Vraag = 50
	naam := func(i int) string { return fmt.Sprintf("Werk/%d.txt", i) }
	for i := range 80 {
		x.schrijf(naam(i), fmt.Sprint("tekst ", i))
	}
	x.schrijf("los.txt", "los")
	x.gelijk()
	rondes := func(n int) Toestand {
		for range n {
			x.ronde()
		}
		return x.p.Toestand()
	}
	stuk := func(m map[string]string, teken string) (n int) {
		for i := range 80 {
			if strings.HasPrefix(m[naam(i)], teken) {
				n++
			}
		}
		return n
	}
	// Vaak hetzelfde bestand bewaren telt één keer.
	for i := range 60 {
		x.schrijf("los.txt", fmt.Sprint("los ", i))
		rondes(2)
	}
	if toe := rondes(4); len(toe.Vragen) != 0 || x.c.plat()["los.txt"] != "los 59" {
		t.Fatalf("%+v", toe.Vragen)
	}
	x.klok = x.klok.Add(2 * time.Hour)
	for i := range 80 {
		x.schrijf(naam(i), fmt.Sprint("onleesbaar ", i))
	}
	toe := rondes(8)
	if len(toe.Vragen) != 1 || toe.Vragen[0].Richting != AndersInCloud || toe.Vragen[0].Aantal != 80 || len(toe.Vragen[0].Voorbeelden) != 5 || toe.Gelijk || stuk(x.c.plat(), "onleesbaar") != 0 {
		t.Fatalf("hoort eerst te vragen: %+v", toe)
	}
	// Ook na opnieuw starten, en als er intussen een paar anders worden bewaard.
	x.p.Sluit()
	x.open()
	x.schrijf("nieuw.txt", "de rest gaat door")
	if toe = rondes(8); len(toe.Vragen) != 1 || toe.Vragen[0].Aantal != 80 || stuk(x.c.plat(), "onleesbaar") != 0 || x.c.vind("nieuw.txt") == nil {
		t.Fatalf("na opnieuw starten: %+v", toe)
	}
	x.p.Beslis(AndersInCloud, false)
	x.ronde()
	x.p.Sluit() // halverwege uit
	x.open()
	x.gelijk()
	if h := x.hier(); stuk(h, "tekst") != 80 || stuk(x.c.plat(), "tekst") != 80 || len(h) != 83 {
		t.Fatalf("hoort terug te komen: %d %d %d", stuk(h, "tekst"), stuk(x.c.plat(), "tekst"), len(h))
	}
	dag, _ := os.ReadDir(filepath.Join(x.pad, EigenMap, "weg", x.klok.Format("2006-01-02"), "Werk"))
	if len(dag) != 80 {
		t.Fatalf("de andere inhoud hoort bij Weggehaald te staan: %d", len(dag))
	}
	// Andersom: in de cloud wordt alles onleesbaar. Wat hier staat, is dan nog goed.
	kapot := func(teken string) {
		for i := range 80 {
			x.c.schrijf(naam(i), fmt.Sprint(teken, i))
		}
	}
	kapot("vernield ")
	if toe = rondes(8); len(toe.Vragen) != 1 || toe.Vragen[0].Richting != AndersHier || toe.Vragen[0].Aantal != 80 || stuk(x.hier(), "tekst") != 80 {
		t.Fatalf("ook hier eerst vragen: %+v", toe)
	}
	x.p.Beslis(AndersHier, false)
	x.gelijk()
	if stuk(x.c.plat(), "tekst") != 80 || stuk(x.hier(), "tekst") != 80 {
		t.Fatal("wat hier stond hoort weer in de cloud te staan")
	}
	kapot("beter ")
	if toe = rondes(8); len(toe.Vragen) != 1 {
		t.Fatalf("%+v", toe)
	}
	x.p.Beslis(AndersHier, true)
	x.gelijk()
	kapot("nog beter ") // hoort bij hetzelfde werk
	x.gelijk()
	if stuk(x.hier(), "nog beter") != 80 {
		t.Fatal("ja is ja")
	}
	// Een map waarin je alleen mag kijken: de goede en de andere staan er allebei.
	x.klok = x.klok.Add(2 * time.Hour)
	x.c.lezen = true
	kapot("vernield ")
	rondes(8)
	x.p.Beslis(AndersHier, false)
	rondes(20)
	if h := x.hier(); stuk(h, "vernield") != 80 || len(h) != 163 {
		t.Fatalf("allebei bewaren: %d van %d", stuk(h, "vernield"), len(h))
	}
}

// De cloud houdt alles van deze computer tegen: dan vragen we het niet voor elk bestand, en gaat het vanzelf verder als het weer mag.
func TestTegengehouden(t *testing.T) {
	x := nieuweProef(t)
	x.schrijf("a.txt", "a")
	x.gelijk()
	dicht, keer := true, 0
	x.c.mis = func(wat string) (error, error) {
		if !dicht || wat == "boom" || wat == "haal" {
			return nil, nil
		}
		if keer++; keer == 2 {
			return nil, nil // was al onderweg
		}
		return &cloud.Fout{Code: 423, Bericht: "Je cloud houdt dit tegen", Rem: true}, nil
	}
	for i := range 200 {
		x.schrijf(fmt.Sprintf("m/%d.txt", i), fmt.Sprint(i))
	}
	x.schrijf("a.txt", "b")
	for range 60 {
		x.ronde()
	}
	toe := x.p.Toestand()
	if toe.Probleem != "tegen" || toe.Gelijk || len(toe.Missers) != 0 || keer > 8 || keer == 0 {
		t.Fatalf("%d keer gevraagd, %+v", keer, toe)
	}
	x.c.schrijf("c.txt", "in de cloud gemaakt")
	dicht = false
	x.gelijk()
	if toe = x.p.Toestand(); toe.Probleem != "" || len(x.c.plat()) != 203 {
		t.Fatalf("hoort weer gewoon te gaan: %d %+v", len(x.c.plat()), toe)
	}
}

func TestRem(t *testing.T) {
	x := nieuweProef(t)
	x.regels.Vraag = 50
	for i := range 40 {
		x.schrijf(fmt.Sprintf("Foto's/%d.jpg", i), fmt.Sprint("foto ", i))
	}
	x.schrijf("los.txt", "los")
	x.gelijk()
	x.doe(os.RemoveAll(x.naar("Foto's")))
	x.schrijf("nieuw.txt", "de rest gaat door")
	for range 8 {
		x.ronde()
	}
	toe := x.p.Toestand()
	if len(toe.Vragen) != 1 || toe.Vragen[0].Aantal != 40 || toe.Vragen[0].Richting != InCloud || x.c.weg != 0 || toe.Gelijk || x.c.vind("nieuw.txt") == nil {
		t.Fatalf("hoort eerst te vragen: %+v", toe)
	}
	// Ook na opnieuw starten blijft het een vraag.
	x.p.Sluit()
	x.open()
	for range 8 {
		x.ronde()
	}
	if len(x.p.Toestand().Vragen) != 1 || x.c.weg != 0 {
		t.Fatal("de vraag is weg na opnieuw starten")
	}
	x.p.Beslis(InCloud, false)
	x.gelijk()
	if h := x.hier(); len(h) != 43 || h["Foto's/7.jpg"] != "foto 7" {
		t.Fatalf("hoort terug te komen: %d", len(h))
	}
	x.c.gooi(x.c.vind("Foto's").ID)
	for range 4 {
		x.ronde()
	}
	toe = x.p.Toestand()
	if len(toe.Vragen) != 1 || toe.Vragen[0].Richting != Hier || len(x.hier()) != 43 {
		t.Fatalf("ook hier eerst vragen: %+v", toe)
	}
	x.p.Beslis(Hier, true)
	x.gelijk()
	if h := x.hier(); len(h) != 2 {
		t.Fatalf("%q", h)
	}
	// Stukje bij beetje telt ook.
	for i := range 80 {
		x.schrijf(fmt.Sprintf("x%d", i), fmt.Sprint(i))
	}
	x.gelijk()
	weg := x.c.weg
	for i := range 80 {
		x.doe(os.Remove(x.naar(fmt.Sprintf("x%d", i))))
		x.ronde()
	}
	for range 5 {
		x.ronde()
	}
	if n := x.c.weg - weg; n > 50 || n < 15 || len(x.p.Toestand().Vragen) != 1 {
		t.Fatalf("%d weg, %+v", n, x.p.Toestand().Vragen)
	}
}

func TestNooitWegDoorEenLegeSchijf(t *testing.T) {
	x := nieuweProef(t)
	x.schrijf("map/a.txt", "a")
	x.schrijf("b.txt", "b")
	x.gelijk()
	// De schijf is niet aangesloten: de map is leeg of bestaat niet.
	x.doe(os.Rename(x.pad, x.pad+"-los"))
	if err := x.ronde(); !errors.Is(err, ErrMapWeg) || x.p.Toestand().Probleem != "mapweg" {
		t.Fatal(err)
	}
	x.doe(os.Mkdir(x.pad, 0o755))
	if err := x.ronde(); !errors.Is(err, ErrMapWeg) {
		t.Fatal(err)
	}
	x.doe(os.Remove(x.pad))
	x.doe(os.Rename(x.pad+"-los", x.pad))
	x.gelijk()
	if len(x.c.plat()) != 3 {
		t.Fatalf("%q", x.c.plat())
	}
	// Een map die we niet mogen lezen is ook niet leeg.
	if os.Getuid() != 0 {
		x.doe(os.Chmod(x.naar("map"), 0))
		for range 5 {
			x.ronde()
		}
		x.doe(os.Chmod(x.naar("map"), 0o755))
		if x.c.vind("map/a.txt") == nil {
			t.Fatal("weg in de cloud omdat we het hier niet konden lezen")
		}
		x.gelijk()
	}
	// Is het geheugen kapot, dan voegen we samen.
	x.p.Sluit()
	x.doe(os.WriteFile(filepath.Join(x.staat, x.k.ID+".jsonl"), []byte("{\"a\":9}\nkapot\n"), 0o600))
	x.doe(os.Remove(x.naar("b.txt")))
	x.open()
	x.gelijk()
	x.is(map[string]string{"map/": "", "map/a.txt": "a", "b.txt": "b"})
}

func TestCloudTeruggezet(t *testing.T) {
	x := nieuweProef(t)
	x.schrijf("oud.txt", "oud")
	x.gelijk()
	rijen, laatste := maps.Clone(x.c.rijen), x.c.laatste
	x.schrijf("later.txt", "van daarna")
	x.schrijf("oud.txt", "oud, bijgewerkt")
	x.gelijk()
	x.c.rijen, x.c.laatste = rijen, laatste
	x.c.schrijf("ander.txt", "krijgt het nummer van later.txt")
	x.gelijk()
	h := x.hier()
	if h["later.txt"] != "van daarna" || h["ander.txt"] != "krijgt het nummer van later.txt" || h["oud.txt"] != "oud" || len(h) != 4 {
		t.Fatalf("%q", h)
	}
}

func TestAlleenKijken(t *testing.T) {
	x := nieuweProef(t)
	x.c.schrijf("d/a.txt", "a")
	x.c.schrijf("b.txt", "b")
	x.c.lezen = true
	x.gelijk()
	x.schrijf("d/a.txt", "aangepast")
	x.schrijf("eigen.txt", "van mij")
	x.doe(os.Rename(x.naar("b.txt"), x.naar("c.txt")))
	for range 8 {
		x.ronde()
	}
	h := x.hier()
	if h["d/a.txt"] != "a" || h["b.txt"] != "b" || h["eigen.txt"] != "van mij" || len(h) != 5 || x.c.verstuurd != 0 || x.c.weg != 0 || len(x.c.plat()) != 3 || x.p.Toestand().AlleenHier != 2 {
		t.Fatalf("%q %+v", h, x.p.Toestand())
	}
}

func TestZonder(t *testing.T) {
	x := nieuweProef(t)
	x.c.schrijf("Groot/film.mp4", "film")
	x.c.schrijf("Groot/deel/x", "x")
	x.c.schrijf("klein.txt", "klein")
	x.gelijk()
	id := x.c.vind("Groot").ID
	x.schrijf("Groot/net.txt", "nog niet in de cloud")
	x.p.StelZonder([]int64{id})
	x.gelijk()
	x.is(map[string]string{"klein.txt": "klein"})
	if x.c.vind("Groot/net.txt") == nil || x.c.vind("Groot/film.mp4") == nil || x.c.weg != 0 {
		t.Fatalf("%q", x.c.plat())
	}
	if _, err := os.Stat(x.naar(".eigencloud/weg/" + x.klok.Format("2006-01-02") + "/Groot")); err == nil {
		t.Fatal("wat in de cloud staat hoeft hier geen ruimte meer te kosten")
	}
	// Een nieuwe map met dezelfde naam is iets anders.
	x.schrijf("Groot/eigen.txt", "e")
	x.gelijk()
	if h := x.hier(); len(h) != 3 || h["klein.txt"] == "" {
		t.Fatalf("%q", h)
	}
	x.p.StelZonder(nil)
	x.gelijk()
	if x.hier()["Groot/film.mp4"] != "film" {
		t.Fatalf("%q", x.hier())
	}
}

func TestNamen(t *testing.T) {
	x := nieuweProef(t)
	x.venster, x.vouwt = true, true
	x.open()
	x.c.schrijf("a:b?.txt", "1")
	x.c.schrijf("A_b_.txt", "2")
	x.c.schrijf("con.txt", "3")
	x.c.schrijf("punt.", "4")
	x.c.schrijf("Map/x", "5")
	x.c.schrijf("map/y", "6")
	x.gelijk()
	if h := x.hier(); len(h) != 8 || h["_con.txt"] != "3" || h["punt_"] != "4" {
		t.Fatalf("%q", h)
	}
	x.schrijf("_con.txt", "3b")
	x.gelijk()
	if x.c.plat()["con.txt"] != "3b" || len(x.c.plat()) != 8 {
		t.Fatalf("%q", x.c.plat())
	}
	// Alleen een hoofdletter anders, aan beide kanten.
	x.doe(os.Rename(x.naar("_con.txt"), x.naar("_CON.txt")))
	x.c.Verplaats(context.Background(), x.c.vind("a:b?.txt").ID, 0, "A:b?.txt")
	x.gelijk()
	if x.c.vind("_CON.txt") == nil {
		t.Fatalf("%q", x.c.plat())
	}
}

func TestNamenLosAccent(t *testing.T) {
	x := nieuweProef(t)
	x.c.schrijf("Ideeën.txt", "zelfde")
	x.schrijf("Ideeën.txt", "zelfde") // zoals een Mac het opschrijft
	x.schrijf(" spatie.txt", "s")
	x.gelijk()
	if h, w := x.hier(), x.c.plat(); len(h) != 2 || len(w) != 2 || w["spatie.txt"] != "s" {
		t.Fatalf("%q %q", h, w)
	}
	if n := inkorten(strings.Repeat("é", 200)+".txt", " (2)"); len(n) > 240 || !strings.HasSuffix(n, "é (2).txt") {
		t.Fatal(n)
	}
}

func TestOnderbroken(t *testing.T) {
	x := nieuweProef(t)
	groot := strings.Repeat("0123456789", 5000)
	x.c.schrijf("film", groot)
	keer := 0
	x.c.mis = func(wat string) (error, error) {
		if wat == "haal" {
			if keer++; keer < 4 {
				return nil, errNet
			}
		}
		return nil, nil
	}
	for range 4 {
		x.ronde()
	}
	i, err := os.Stat(x.p.eigen("deel", deelNaam(*x.c.vind("film"))))
	if err == nil && i.Size() < 30000 {
		t.Fatal("hoort verder te gaan waar het ophield", i.Size())
	}
	x.gelijk()
	x.is(map[string]string{"film": groot})
}

// TestWillekeurig doet aan beide kanten van alles door elkaar, met storingen, uitval en opnieuw starten ertussen. Daarna moet het gelijk
// zijn, en alles wat niemand zelf heeft weggegooid of overschreven moet er nog zijn.
func TestWillekeurig(t *testing.T) {
	n := 3000
	if s := os.Getenv("KEREN"); s != "" {
		fmt.Sscan(s, &n)
	}
	if s := os.Getenv("ZAAD"); s != "" {
		var z uint64
		fmt.Sscan(s, &z)
		willekeurig(t, z, true)
		return
	}
	var van int
	fmt.Sscan(os.Getenv("VANAF"), &van)
	for z := van; z < van+n; z++ {
		t.Run(fmt.Sprint(z), func(t *testing.T) { t.Parallel(); willekeurig(t, uint64(z), false) })
	}
}

type gek struct {
	*proef
	r   *rand.Rand
	weg map[string]bool // deze inhoud heeft iemand zelf weggedaan
	n   int
	log []string
	in  bool // iemand is hier net bezig, dus niet nog iemand ertussendoor
}

func (g *gek) zeg(f string, a ...any) { g.log = append(g.log, fmt.Sprintf(f, a...)) }
func (g *gek) vers() string {
	g.n++
	return fmt.Sprintf("t%d%s", g.n, strings.Repeat(".", []int{0, 3, 3, 9, 5000}[g.r.IntN(5)]))
}
func kies[T any](r *rand.Rand, l []T) T { return l[r.IntN(len(l))] }

var delen = []string{"a", "b", "c", "d", "A", "e.txt", "é", "x.tmp", "a:b"}

func (g *gek) nieuwPad(mappen []string) string {
	m := kies(g.r, append(mappen, "", ""))
	return m + kies(g.r, delen)
}
func splits(m map[string]string) (mappen, bestanden []string) {
	for _, k := range sleutels(m) {
		if strings.HasSuffix(k, "/") {
			mappen = append(mappen, k)
		} else {
			bestanden = append(bestanden, k)
		}
	}
	return
}
func (g *gek) vrijHier(rel string) bool {
	es, err := os.ReadDir(filepath.Dir(g.naar(rel)))
	if err != nil {
		return false
	}
	for _, e := range es {
		if e.Name() == filepath.Base(rel) || g.vouwt && strings.EqualFold(e.Name(), filepath.Base(rel)) {
			return false
		}
	}
	return true
}
func (g *gek) doeHier() {
	if g.in {
		return
	}
	g.in = true
	defer func() { g.in = false }()
	if g.p.s != nil && g.r.IntN(3) == 0 {
		g.doeLeeg()
		return
	}
	h := g.hier()
	mappen, bestanden := splits(h)
	alles := append(slices.Clone(mappen), bestanden...)
	dood := func(pad string) {
		for k, v := range h {
			if k == pad || strings.HasSuffix(pad, "/") && strings.HasPrefix(k, pad) {
				g.weg[v] = true
			}
		}
	}
	switch g.r.IntN(13) {
	case 12:
		if len(alles) > 0 { // iemand haalt het uit onze map
			pad, naar := kies(g.r, alles), fmt.Sprintf("%s-buiten/%d", g.pad, len(g.log))
			os.MkdirAll(g.pad+"-buiten", 0o755)
			if err := os.Rename(g.naar(pad), naar); err != nil {
				g.t.Fatal(err)
			}
			g.zeg("hier naar buiten %s", pad)
		}
	case 0, 1, 2:
		pad := g.nieuwPad(mappen)
		if g.vrijHier(pad) && !(g.venster && strings.Contains(pad, ":")) {
			s := g.vers()
			if Negeer(filepath.Base(pad)) {
				g.weg[s] = true
			}
			g.schrijf(pad, s)
			g.zeg("hier nieuw %s %.5s", pad, s)
		}
	case 3:
		pad := g.nieuwPad(mappen)
		if g.vrijHier(pad) && !Negeer(filepath.Base(pad)) && !(g.venster && strings.Contains(pad, ":")) {
			os.Mkdir(g.naar(pad), 0o755)
			g.zeg("hier map %s", pad)
		}
	case 4, 5:
		if len(bestanden) > 0 {
			pad, s := kies(g.r, bestanden), g.vers()
			dood(pad)
			if g.r.IntN(2) == 0 { // zoals veel programma's bewaren
				g.schrijf(pad+".tmp", s)
				os.Rename(g.naar(pad+".tmp"), g.naar(pad))
			} else {
				g.schrijf(pad, s)
			}
			g.zeg("hier schrijf %s %.5s", pad, s)
		}
	case 6, 7, 8:
		if len(alles) > 0 {
			van := kies(g.r, alles)
			naar := g.nieuwPad(mappen)
			if g.vrijHier(naar) && !strings.HasPrefix(naar+"/", van) && !Negeer(filepath.Base(naar)) && !(g.venster && strings.Contains(naar, ":")) {
				if err := os.Rename(g.naar(van), g.naar(naar)); err != nil {
					g.t.Fatal(err)
				}
				g.zeg("hier verplaats %s -> %s", van, naar)
			}
		}
	case 9:
		if len(alles) > 0 {
			pad := kies(g.r, alles)
			dood(pad)
			os.RemoveAll(g.naar(pad))
			g.zeg("hier weg %s", pad)
		}
	case 10:
		if len(bestanden) > 0 { // kopie, met dezelfde datum
			van, naar := kies(g.r, bestanden), g.nieuwPad(mappen)
			if g.vrijHier(naar) && !Negeer(filepath.Base(naar)) && !(g.venster && strings.Contains(naar, ":")) {
				s, err := g.opent(van)
				if err != nil {
					return
				}
				i, _ := os.Stat(g.naar(van))
				g.schrijf(naar, s)
				os.Chtimes(g.naar(naar), i.ModTime(), i.ModTime())
				g.weg[s] = true
				g.zeg("hier kopie %s -> %s", van, naar)
			}
		}
	case 11:
		if len(alles) > 1 { // twee wisselen van plek
			a, b := kies(g.r, alles), kies(g.r, alles)
			if !strings.HasPrefix(a, b) && !strings.HasPrefix(b, a) {
				os.Rename(g.naar(a), g.naar("ruil.tmp"))
				os.Rename(g.naar(b), g.naar(a))
				os.Rename(g.naar("ruil.tmp"), g.naar(b))
				g.zeg("hier ruil %s <-> %s", a, b)
			}
		}
	}
}
func (g *gek) opent(rel string) (string, error) {
	return g.lees(rel)
}

// doeLeeg is wat iemand in Verkenner of in het venster kan kiezen als er lege bestanden zijn.
func (g *gek) doeLeeg() {
	mappen, bestanden := splits(g.hier())
	alles := append(append(slices.Clone(mappen), bestanden...), "")
	switch g.r.IntN(6) {
	case 0, 1:
		if len(bestanden) > 0 {
			pad := kies(g.r, bestanden)
			_, err := g.opent(pad)
			g.zeg("hier open %s %v", pad, err)
		}
	case 2, 3, 4:
		pad, wil := kies(g.r, alles), pin(g.r.IntN(3))
		if pad == "" && wil == pinLos {
			return
		}
		g.p.s.zetPin(g.naar(pad), wil)
		g.zeg("hier pin %q %d", pad, wil)
	case 5:
		id := int64(0)
		if len(g.p.g.alles) > 0 && g.r.IntN(4) > 0 {
			id = kies(g.r, slices.Sorted(maps.Keys(g.p.g.alles)))
		}
		hoe := Hoe(g.r.IntN(3))
		g.p.Kies(id, hoe)
		g.zeg("venster: %d kies %d", id, hoe)
	}
}
func (g *gek) doeDaar() {
	c := g.c
	c.mu.Lock()
	defer c.mu.Unlock()
	defer func() { // wat onder een tijdelijke naam staat, houden we niet bij
		for k, v := range c.plat() {
			if slices.ContainsFunc(strings.Split(k, "/"), func(d string) bool { return Negeer(d) }) {
				g.weg[v] = true
			}
		}
	}()
	h := c.plat()
	mappen, bestanden := splits(h)
	alles := append(slices.Clone(mappen), bestanden...)
	id := func(pad string) int64 {
		if pad = strings.TrimSuffix(pad, "/"); pad == "" {
			return 0
		}
		return c.vind(pad).ID
	}
	dood := func(pad string) {
		for k, v := range h {
			if k == pad || strings.HasSuffix(pad, "/") && strings.HasPrefix(k, pad) {
				g.weg[v] = true
			}
		}
	}
	splitsPad := func(pad string) (int64, string) {
		i := strings.LastIndex(pad, "/")
		return id(pad[:i+1]), pad[i+1:]
	}
	switch g.r.IntN(11) {
	case 0, 1, 2:
		pad := g.nieuwPad(mappen)
		if c.vind(pad) == nil {
			s := g.vers()
			c.schrijf(pad, s)
			g.zeg("daar nieuw %s %.5s", pad, s)
		}
	case 3:
		pad := g.nieuwPad(mappen)
		if c.vind(pad) == nil {
			c.schrijf(pad+"/", "")
			g.zeg("daar map %s", pad)
		}
	case 4, 5:
		if len(bestanden) > 0 {
			pad, s := kies(g.r, bestanden), g.vers()
			dood(pad)
			if g.r.IntN(3) == 0 {
				c.gooi(id(pad))
				g.zeg("daar vervang %s %.5s", pad, s)
			} else {
				g.zeg("daar schrijf %s %.5s", pad, s)
			}
			c.schrijf(pad, s)
		}
	case 6, 7, 8:
		if len(alles) > 0 {
			van, naar := kies(g.r, alles), g.nieuwPad(mappen)
			m, naam := splitsPad(naar)
			if c.vind(naar) == nil && !c.onder(m, id(van)) {
				r := c.rijen[id(van)]
				r.Ouder, r.Naam = m, naam
				c.rijen[r.ID] = r
				g.zeg("daar verplaats %s -> %s", van, naar)
				if Negeer(naam) || Negeer(filepath.Base(van)) {
					dood(van)
				}
			}
		}
	case 9:
		if len(alles) > 0 {
			pad := kies(g.r, alles)
			dood(pad)
			c.gooi(id(pad))
			g.zeg("daar weg %s", pad)
		}
	case 10:
		if len(alles) > 1 {
			a, b := kies(g.r, alles), kies(g.r, alles)
			if !strings.HasPrefix(a, b) && !strings.HasPrefix(b, a) {
				x, y := c.rijen[id(a)], c.rijen[id(b)]
				x.Ouder, y.Ouder, x.Naam, y.Naam = y.Ouder, x.Ouder, y.Naam, x.Naam
				c.rijen[x.ID], c.rijen[y.ID] = x, y
				g.zeg("daar ruil %s <-> %s", a, b)
				if Negeer(x.Naam) || Negeer(y.Naam) {
					dood(a)
					dood(b)
				}
			}
		}
	}
}

func willekeurig(t *testing.T, zaad uint64, praat bool) {
	x := nieuweProef(t)
	g := &gek{proef: x, r: rand.New(rand.NewPCG(zaad, 7)), weg: map[string]bool{}}
	if zaad%2 == 1 {
		x.venster, x.vouwt = true, true
		x.open()
	}
	if zaad%3 == 0 && runtime.GOOS != "darwin" {
		x.maakLicht()
	}
	storing := g.r.IntN(3) == 0
	wild := g.r.IntN(2) == 0
	defer func() {
		if t.Failed() || praat {
			t.Log(strings.Join(g.log, "\n"))
		}
	}()
	for range 5 + g.r.IntN(25) {
		if zaad%3 == 1 && x.p.s == nil && runtime.GOOS != "darwin" && g.r.IntN(12) == 0 {
			g.zeg("voortaan pas ophalen bij openen")
			x.maakLicht()
			x.p.LeegNa = g.r.IntN(2)
		}
		if storing {
			x.c.mis = func(wat string) (error, error) {
				g.zeg("  vraag %s", wat)
				switch g.r.IntN(12) {
				case 0:
					return errNet, nil
				case 1:
					return nil, errNet
				}
				return nil, nil
			}
		} else {
			x.c.mis = func(wat string) (error, error) { g.zeg("  vraag %s", wat); return nil, nil }
		}
		if wild {
			x.c.tussendoor = func() {
				switch g.r.IntN(12) {
				case 0:
					if !x.vouwt { // een echte schijf zou hier weigeren wat alleen in hoofdletters verschilt
						g.doeHier()
					}
				case 1:
					g.doeDaar()
				}
			}
		}
		for range g.r.IntN(5) {
			if g.r.IntN(2) == 0 {
				g.doeHier()
			} else {
				g.doeDaar()
			}
		}
		x.klok = x.klok.Add(time.Duration(g.r.IntN(8000)) * time.Millisecond)
		if g.r.IntN(12) == 0 { // de computer valt uit
			g.zeg("uitval")
			x.open()
		}
		if g.r.IntN(4) > 0 {
			g.zeg("ronde")
			x.klok = x.klok.Add(3 * time.Second)
			voor := x.p.g.grootte
			x.p.Ronde(context.Background())
			if g.r.IntN(15) == 0 { // valt uit terwijl het geheugen geschreven wordt: de laatste regels zijn weg of half
				waar := filepath.Join(x.staat, x.k.ID+".jsonl")
				if x.p.g.f != nil && x.p.g.grootte > voor && x.p.g.grootte > x.p.g.vorige {
					g.zeg("uitval tijdens schrijven")
					x.p.g.f.Close()
					os.Truncate(waar, x.p.g.grootte-g.r.Int64N(x.p.g.grootte-x.p.g.vorige+1))
					x.open()
					continue
				}
			}
			for tk := x.p.neem(false); tk != nil && g.r.IntN(8) > 0; tk = x.p.neem(false) {
				g.in = tk.soort == vult
				x.p.lever(x.p.voerUit(context.Background(), tk))
				g.in = false
			}
			if praat {
				g.zeg("     hier %.9q\n     daar %.9q", x.hier(), x.c.plat())
				for _, e := range opNummer(x.p.g.alles) {
					g.zeg("     %d %s %s %.4s", e.ID, e.Naam, e.Lokaal, x.c.inhoud[e.Sha])
				}
				for _, k := range x.p.lijst {
					g.zeg("     %s %s", k.Wat, k.Pad)
				}
				x.p.lijst = nil
			}
			for k, tk := range x.p.loopt { // wat niet af kwam is afgebroken
				if !tk.af {
					delete(x.p.loopt, k)
				}
			}
		}
	}
	x.c.mis, x.c.tussendoor = nil, nil
	g.zeg("en nu gelijk")
	x.gelijk()
	for rel, s := range x.hier() { // en wat nog leeg is gaat ook echt open
		if x.isLeeg(rel) {
			if b, err := x.lees(rel); err != nil || b != s {
				t.Fatalf("%s openen: %.9q %v, verwacht %.9q", rel, b, err, s)
			}
		}
	}
	er := map[string]bool{}
	for _, v := range x.hier() {
		er[v] = true
	}
	filepath.WalkDir(x.pad+"-buiten", func(pad string, d os.DirEntry, _ error) error {
		if d == nil || d.IsDir() {
			return nil
		}
		if x.p.s != nil {
			if i, _ := x.p.kijk(pad); i.leeg {
				if m, _ := x.p.s.wie(pad); x.c.rijen[m.ID].Sha == m.Sha {
					er[x.c.inhoud[m.Sha]] = true
				}
				return nil
			}
		}
		b, _ := os.ReadFile(pad)
		er[string(b)] = true
		return nil
	})
	for _, v := range x.c.plat() { // ook onder een tijdelijke naam in de cloud
		er[v] = true
	}
	for i := 1; i <= g.n; i++ {
		s := fmt.Sprintf("t%d", i)
		for _, plus := range []int{0, 3, 9, 5000} {
			s := s + strings.Repeat(".", plus)
			if _, ooit := x.c.inhoud[shaVan(s)]; ooit && !g.weg[s] && !er[s] {
				t.Fatalf("inhoud kwijt: %.8s\nhier %.300q", s, sleutels(x.hier()))
			}
		}
	}
	if _, err := os.ReadDir(x.p.eigen("onderweg")); err != nil {
		t.Fatal(err)
	}
}
