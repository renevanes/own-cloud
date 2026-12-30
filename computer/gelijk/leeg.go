package gelijk

import (
	"context"
	"errors"
	"log"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"eigencloud/computer/cloud"
)

// Een leeg bestand staat gewoon in de map, met zijn naam, grootte en datum, maar neemt nog geen ruimte in. De inhoud komt uit de cloud zodra
// iemand het opent. Kan nu alleen op Windows (leeg_windows.go); de proeven doen het op Linux na (leegnep_linux_test.go).
//
// De regels die hier bij komen:
//   - Van een leeg bestand lezen we nooit zelf de inhoud: dan zou alles alsnog binnenkomen.
//   - Een bestand wordt pas leeg als we vlak daarvoor opnieuw uitrekenden dat precies deze inhoud in de cloud staat, met het bestand dicht
//     voor anderen. De datum en grootte zijn daarvoor niet genoeg: er zijn programma's die een bestand wijzigen en de datum laten staan.
//   - Een oudere versie van dit programma kent lege bestanden niet, en blijft van zo'n map af (merk.Licht).

// Merk zit in elk leeg bestand en zegt welk bestand in de cloud het is.
type Merk struct {
	ID      int64  `json:"i"`
	Gemaakt int64  `json:"c"`
	Sha     string `json:"s,omitempty"`
	Grootte int64  `json:"g,omitempty"`
}

func merkVan(c cloud.Rij) Merk {
	return Merk{ID: c.ID, Gemaakt: c.Gemaakt, Sha: c.Sha, Grootte: c.Grootte}
}

// schil is wat het systeem met lege bestanden kan.
type schil interface {
	bekijk(pad string, d *ding)                                  // vult aan wat leesMap en kijk niet zien
	wie(pad string) (Merk, error)                                // welk bestand uit de cloud dit is
	maak(pad string, m Merk, gewijzigd int64) error              // een nieuw leeg bestand; staat er al iets, dan een fout
	ververs(pad string, n *Knoop, m Merk, gewijzigd int64) error // een leeg bestand wordt een andere versie, en blijft leeg
	vink(pad string, n *Knoop, m Merk) error                     // dit is zoals in de cloud: het systeem toont er een vinkje bij
	leeg(ctx context.Context, pad string, n *Knoop, m Merk) error
	vul(ctx context.Context, pad string) error
	zetPin(pad string, wil pin) error
	waar(nummer uint64) (string, Merk, bool) // waar een leeg bestand nu staat dat uit onze map verdween
	gewoon(pad string)                       // het hoort niet meer bij een cloud
	sluit()
}

var (
	ErrKanNietLeeg = errors.New("leegkanniet") // dit systeem of deze schijf kent geen lege bestanden
	ErrAnderBaas   = errors.New("anderbaas")   // een ander programma, zoals OneDrive, beheert deze map al
	errAndersDan   = errors.New("de inhoud is hier anders dan in de cloud")
)

// Bord is hoe Verkenner over onze map vertelt.
type Bord struct{ Naam, Versie, Icoon string }

// Luik haalt de inhoud van een leeg bestand op het moment dat iemand het opent. Het staat los van het gelijk houden en blijft dus ook tijdens
// een pauze open.
type Luik struct {
	wolk   func() Wolk
	nieuws func() // er is iets geopend
	s      schil

	mu     sync.Mutex
	open   map[int64]*opening
	n      int64
	fouten map[int64]error
}
type opening struct {
	pad     string
	grootte int64
	gedaan  atomic.Int64
	start   time.Time
}

func maakLuik(wolk func() Wolk, nieuws func()) *Luik {
	return &Luik{wolk: wolk, nieuws: nieuws, open: map[int64]*opening{}, fouten: map[int64]error{}}
}
func (l *Luik) Sluit() { l.s.sluit() }
func (l *Luik) begin(pad string, grootte int64) (*opening, func()) {
	o := &opening{pad: pad, grootte: grootte, start: time.Now()}
	l.mu.Lock()
	l.n++
	n := l.n
	l.open[n] = o
	l.mu.Unlock()
	return o, func() { l.mu.Lock(); delete(l.open, n); l.mu.Unlock(); l.nieuws() }
}

// Opent: wat er nu binnenkomt omdat iemand het opende.
func (l *Luik) Opent() []Onderweg {
	l.mu.Lock()
	defer l.mu.Unlock()
	uit := []Onderweg{}
	for _, o := range l.open {
		uit = append(uit, Onderweg{o.pad, false, o.grootte, min(o.gedaan.Load(), o.grootte), o.start})
	}
	slices.SortFunc(uit, func(a, b Onderweg) int { return a.start.Compare(b.start) })
	return uit
}

// Waarom iets niet openging, in de woorden van de cloud. Het systeem geeft ons alleen een eigen nummer terug.
func (l *Luik) misging(id int64, err error) { l.mu.Lock(); l.fouten[id] = err; l.mu.Unlock() }
func (l *Luik) waarom(id int64, err error) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	if e := l.fouten[id]; e != nil {
		delete(l.fouten, id)
		return e
	}
	return err
}

// ───────── In de ronde ─────────

// Hoe iemand een map op deze computer wil hebben.
type Hoe uint8

const (
	BijOpenen Hoe = iota // de inhoud komt pas als iemand een bestand opent
	AltijdHier
	Vrijmaken // één keer: alles leeg wat niet altijd hier hoort te zijn
)

// Kies hoe een map (of p.Map: alles) hier staat. Dat komt op de mappen en bestanden zelf te staan, op dezelfde manier als in Verkenner.
// Bestaat de map hier nog niet, dan gebeurt het zodra hij er is.
func (p *Paar) Kies(id int64, hoe Hoe) { p.mu.Lock(); p.wens[id] = min(hoe, Vrijmaken); p.mu.Unlock() }

// StelLeegNa: zoveel dagen niet gebruikt en het wordt weer leeg.
func (p *Paar) StelLeegNa(dagen int) { p.mu.Lock(); p.LeegNa = dagen; p.mu.Unlock() }

// Kent het systeem deze map niet (meer), dan staat dit bestand in onze verborgen map tot we daar rekening mee hielden.
const nieuwBij = "nieuw"

func zetNieuw(k Keuze) error {
	return os.WriteFile(filepath.Join(k.Pad, EigenMap, nieuwBij), nil, 0o644)
}

// nietMeerLeeg: het systeem kende deze map niet meer. Lege bestanden zijn dan weg zonder dat iemand ze weggooide. Vergeten we ze, dan zetten
// we ze opnieuw klaar; anders zou het lijken of ze in de cloud ook weg mogen.
func (p *Paar) nietMeerLeeg() {
	for _, e := range p.g.alles {
		if e.Hol != 0 {
			p.g.Weg(e.ID)
		}
	}
}

func (r *ronde) wensen() {
	p := r.p
	if p.s == nil {
		return
	}
	p.mu.Lock()
	for id, hoe := range p.wens {
		p.g.ZetWens(id, hoe)
	}
	clear(p.wens)
	p.mu.Unlock()
	for id, hoe := range p.g.wensen {
		n := r.mapKnoop(id)
		if n == nil {
			if id != p.Map && !r.zie(id) && !r.zonder[id] {
				p.g.WensKlaar(id) // die map is er niet meer
			}
			continue
		}
		if !r.pinAlles(n, hoe) {
			p.opnieuw(p.nu().Add(10 * time.Second))
			continue
		}
		p.g.WensKlaar(id)
	}
}
func (r *ronde) pinAlles(n *Knoop, hoe Hoe) bool {
	wil := n.pin()
	switch {
	case hoe == AltijdHier:
		wil = pinVast
	case n.soort == bestand && !n.leeg && (hoe == BijOpenen || !r.hoortHier(n)):
		wil = pinLos
	case hoe == BijOpenen:
		wil = pinGeen
	}
	goed := !n.dicht
	if n.soort != ander && n.pin() != wil {
		if err := r.p.s.zetPin(r.p.padVan(n), wil); err != nil {
			goed = false
		} else {
			n.vast, n.los = wil == pinVast, wil == pinLos
		}
	}
	for _, k := range n.opRij() {
		goed = r.pinAlles(k, hoe) && goed
	}
	return goed
}

// hoortHier: heeft iemand dit, of de map waar het in staat, gekozen om altijd hier te hebben? Wat het dichtst bij staat telt.
func (r *ronde) hoortHier(n *Knoop) bool {
	for ; n != nil; n = n.ouder {
		if n.vast || n.los {
			return n.vast
		}
	}
	return false
}

func (r *ronde) merk(n *Knoop) (Merk, bool) {
	if n.merk == nil {
		m, err := r.p.s.wie(r.p.padVan(n))
		if err != nil || m.ID <= 0 {
			return Merk{}, false
		}
		n.merk = &m
	}
	return *n.merk, true
}
func (r *ronde) leegMerk(n *Knoop) (Merk, bool) {
	if !n.leeg {
		return Merk{}, false
	}
	return r.merk(n)
}
func hoortErbij(m Merk, e *Basis) bool {
	return !e.Map && (m.ID == e.ID && m.Gemaakt == e.Gemaakt || m.ID == e.Hol)
}

// hoortBij: staat er op de plek van een bestand nu een leeg bestand, dan is het alleen hetzelfde als dat in zijn merk staat. Bij een gewoon
// bestand geldt andere inhoud als een nieuwe versie; van een leeg bestand hebben we de inhoud niet, en die is ook nog gewoon in de cloud.
func (r *ronde) hoortBij(n *Knoop, e *Basis) bool {
	if r.p.inodes && n.inode == e.Inode && e.Hol != 0 && e.Sinds == 0 {
		return true
	}
	m, ok := r.merk(n)
	return ok && hoortErbij(m, e)
}

// zoekLeeg: verplaatste lege bestanden herkennen we aan hun merk.
func (r *ronde) zoekLeeg(kwijt []*Basis) {
	p := r.p
	if p.s == nil {
		return
	}
	for id := range p.elders {
		if r.plek[id] == nil {
			r.onbekend[id] = true
		}
	}
	r.alles(func(n *Knoop) {
		if !n.leeg || n.e != nil {
			return
		}
		m, ok := r.merk(n)
		if !ok {
			return
		}
		e := p.g.alles[m.ID]
		if e == nil || !hoortErbij(m, e) {
			i := slices.IndexFunc(kwijt, func(e *Basis) bool { return e.Hol == m.ID })
			if i < 0 {
				return
			}
			e = kwijt[i]
		}
		if r.plek[e.ID] == nil {
			r.zet(n, e)
		}
	})
}

// herken: een leeg bestand dat we niet kennen, terwijl het wel in de cloud staat. Dat is zo als ons geheugen weg was. Waar het in de cloud
// staat telt dan: vandaar dat de plek hier (-1) nergens op lijkt.
func (r *ronde) herken() {
	p := r.p
	if p.s == nil {
		return
	}
	r.alles(func(n *Knoop) {
		if !n.leeg || n.e != nil {
			return
		}
		m, ok := r.merk(n)
		if !ok || p.g.alles[m.ID] != nil {
			return
		}
		if c, ok := r.rij(m.ID); ok && !c.Map && c.Gemaakt == m.Gemaakt {
			r.zet(n, p.g.Zet(Basis{ID: c.ID, Ouder: -1, Lokaal: n.naam, Sha: m.Sha, Grootte: n.grootte, Mtime: n.mtime, Inode: n.inode, Gemaakt: c.Gemaakt, Hol: m.ID}))
			r.n++
		}
	})
}

// laat: een ronde die lang duurt gaat straks verder. Dan ziet iemand in het venster hoe ver we zijn.
func (r *ronde) laat() bool {
	if r.p.nu().Sub(r.begin) < 15*time.Second {
		return false
	}
	r.vers = true
	return true
}

// zelfdeLeeg: een leeg bestand dat we kennen. Kwam er in de cloud een nieuwe versie, dan wordt het daar een leeg bestand van.
func (r *ronde) zelfdeLeeg(n *Knoop, c cloud.Rij) {
	p, e := r.p, n.e
	if e.Hol == 0 || e.Sinds != 0 || e.Komt != "" || e.Vraagt != "" || n.mtime != e.Mtime || n.grootte != e.Grootte || n.inode != e.Inode {
		m, ok := r.merk(n)
		if !ok {
			return
		}
		x := *e
		x.Sha, x.Hol, x.Komt, x.Vraagt, x.Sinds, x.Mtime, x.Grootte, x.Inode = m.Sha, m.ID, "", "", 0, n.mtime, n.grootte, n.inode
		n.e = p.g.Zet(x)
		e = n.e
	}
	if e.Sha != c.Sha || e.Hol != c.ID || n.grootte != c.Grootte {
		if !r.mag(sleutelID(c.ID)) || r.laat() {
			return
		}
		if c.Grootte == 0 { // een bestand zonder inhoud kan niet leeg zijn
			if klaar := r.gehaald(c, p.toon(n)); klaar != "" {
				r.leg(n, c, klaar)
			}
			return
		}
		if err := p.s.ververs(p.padVan(n), n, merkVan(c), c.Gewijzigd); err != nil {
			r.foutSchijf(sleutelID(c.ID), p.toon(n), err)
			return
		}
		r.staatLeeg(n, c)
		return
	}
	if r.hoortHier(n) {
		if r.mag(sleutelID(c.ID)) {
			if tekort(p.Pad, c.Grootte) {
				r.fout(sleutelID(c.ID), p.toon(n), "schijfvol", "", 2*time.Minute)
				return
			}
			r.taak(&taak{soort: vult, sleutel: sleutelID(c.ID), pad: p.padVan(n), toon_: p.toon(n), grootte: n.grootte, knoop: n, rij: c, merk: merkVan(c)})
		}
	} else if !n.afgevinkt && !r.laat() {
		p.s.vink(p.padVan(n), n, merkVan(c))
	}
}

// staatLeeg legt vast dat hier nu een leeg bestand van c staat.
func (r *ronde) staatLeeg(n *Knoop, c cloud.Rij) {
	p := r.p
	d, err := p.kijk(p.padVan(n))
	if err != nil || !d.leeg {
		r.vers = true
		return
	}
	n.grootte, n.mtime, n.inode, n.cloudstand, n.merk = d.grootte, d.mtime, d.inode, d.cloudstand, nil
	n.ouder.kinderen[p.sleutel(n.naam)] = n
	x := basisVan(c, n)
	if e := n.e; e != nil {
		x.Ouder, x.Naam, x.Lokaal, x.Nog = e.Ouder, e.Naam, e.Lokaal, e.Nog
	}
	x.Hol = c.ID
	r.zet(n, p.g.Zet(x))
}

// zetKlaar maakt een leeg bestand.
func (r *ronde) zetKlaar(m *Knoop, c cloud.Rij) {
	p := r.p
	if r.laat() {
		return
	}
	naam, bez := r.vrijVoor(m, c, nil)
	if bez != nil {
		r.vers = true
		return
	}
	n := &Knoop{ouder: m, naam: naam, soort: bestand}
	if err := p.s.maak(p.padVan(n), merkVan(c), c.Gewijzigd); err != nil {
		r.foutSchijf(sleutelID(c.ID), p.toon(n), err)
		return
	}
	r.staatLeeg(n, c)
}

// leegOpPlek: in de cloud komt iets nieuws, en hier staat onder die naam een leeg bestand dat we niet kennen.
func (r *ronde) leegOpPlek(n *Knoop, c cloud.Rij) {
	p := r.p
	m, ok := r.merk(n)
	if !ok || p.boom.Heeft(m.ID) {
		return // dat krijgt eerst zijn inhoud (wees), en dan zijn het twee gewone bestanden
	}
	r.zet(n, p.g.Zet(Basis{ID: c.ID, Ouder: c.Ouder, Naam: c.Naam, Lokaal: n.naam, Sha: m.Sha, Grootte: n.grootte, Mtime: n.mtime, Inode: n.inode, Gemaakt: c.Gemaakt, Hol: m.ID}))
	r.zelfdeLeeg(n, c)
}

// wees: een leeg bestand waarvan we niet weten waar het in de cloud hoort. Kan de inhoud er nog bij, dan halen we die en is het daarna een
// gewoon nieuw bestand. Anders blijft het staan met de uitleg erbij.
func (r *ronde) wees(n *Knoop) {
	p := r.p
	pad := p.toon(n)
	if !r.mag(sleutelPad(pad)) {
		if m := p.mis[sleutelPad(pad)]; m != nil {
			m.net = true // het staat er nog
		}
		return
	}
	m, ok := r.merk(n)
	if !ok {
		r.fout(sleutelPad(pad), pad, "leeg", "", time.Hour)
		return
	}
	r.taak(&taak{soort: vult, sleutel: sleutelPad(pad), pad: p.padVan(n), toon_: pad, grootte: n.grootte, knoop: n, merk: m, wees: true})
}

// vol: een gewoon bestand dat hier en in de cloud hetzelfde is.
func (r *ronde) vol(n *Knoop, c cloud.Rij) {
	p, e := r.p, n.e
	if !r.hoortHier(n) && n.grootte > 0 && (n.los || p.oud(n)) {
		r.maakLeeg(n)
		return
	}
	if n.los && n.grootte == 0 {
		p.s.zetPin(p.padVan(n), pinGeen)
	}
	if e.Sinds == 0 { // het staat hier net
		x := *e
		x.Sinds = p.nu().Unix()
		n.e = p.g.Zet(x)
	}
	if (!n.gemerkt || !n.afgevinkt) && !r.laat() {
		p.s.vink(p.padVan(n), n, merkVan(c)) // lukt het niet, dan de volgende keer
	}
}

// oud: niemand gebruikte dit zolang als iemand koos. Windows houdt lang niet altijd bij wanneer iets gelezen is; dan telt wanneer het
// binnenkwam of veranderde.
func (p *Paar) oud(n *Knoop) bool {
	p.mu.Lock()
	dagen := p.LeegNa
	p.mu.Unlock()
	if dagen <= 0 || n.e.Sinds == 0 {
		return false
	}
	laatst := max(n.e.Sinds, n.gelezen/1e9)
	return p.nu().Unix()-laatst > int64(dagen)*24*3600
}

// maakLeeg zet het leegmaken in de rij. Eerst schrijven we op dat het leeg kan zijn (zie nietMeerLeeg).
func (r *ronde) maakLeeg(n *Knoop) {
	p, e := r.p, n.e
	if w := p.nietLeeg[e.ID]; w.tot.After(p.nu()) {
		p.opnieuw(w.tot)
		return
	}
	if e.Hol != e.ID || e.Sinds == 0 {
		x := *e
		x.Hol, x.Sinds = e.ID, max(e.Sinds, 1) // of het lukte staat pas vast als we het merk lazen
		n.e = p.g.Zet(x)
		e = n.e
	}
	r.taak(&taak{soort: leegt, sleutel: "leeg " + sleutelID(e.ID), pad: p.padVan(n), toon_: p.toon(n), grootte: n.grootte, knoop: n, merk: Merk{ID: e.ID, Gemaakt: e.Gemaakt, Sha: e.Sha, Grootte: n.grootte}})
}

// buiten: een leeg bestand dat hier weg is kan uit onze map gehaald zijn, los of met de map waar het in zat. Dan krijgt het daar eerst zijn
// inhoud, en pas daarna mag het in de cloud weg. In de prullenbak hoeft dat niet: de cloud heeft een eigen prullenbak.
func (r *ronde) buiten(e *Basis) bool {
	p := r.p
	if p.s == nil || e.Hol == 0 || e.Map || !p.inodes {
		return false
	}
	pad, m, ok := p.s.waar(e.Inode)
	if !ok || !hoortErbij(m, e) || strings.Contains(strings.ToLower(pad), `\$recycle.bin\`) {
		return false
	}
	sl := "buiten " + sleutelID(e.ID)
	switch {
	case !r.mag(sl) || onderMap(pad, p.Pad):
	case tekort(filepath.Dir(pad), e.Grootte):
		r.fout(sl, pad, "schijfvol", "", 2*time.Minute)
	case !slices.ContainsFunc(r.taken, func(t *taak) bool { return t.sleutel == sl }):
		r.taak(&taak{soort: vult, sleutel: sl, pad: pad, toon_: pad, grootte: e.Grootte, knoop: &Knoop{soort: bestand, inode: e.Inode, grootte: e.Grootte, mtime: e.Mtime}, merk: m, wees: true, buiten: true})
	}
	return true
}
func onderMap(pad, map_ string) bool {
	r, err := filepath.Rel(strings.ToLower(map_), strings.ToLower(pad))
	return err == nil && r != ".." && !strings.HasPrefix(r, ".."+string(filepath.Separator))
}

func (p *Paar) vul(ctx context.Context, t *taak) error {
	err := p.s.vul(ctx, t.pad)
	if err == nil && t.buiten {
		p.s.gewoon(t.pad)
	}
	if err == nil {
		t.gedaan.Store(t.grootte)
		return nil
	}
	return p.luik.waarom(t.merk.ID, err)
}

// uitstel: eerst snel weer proberen (vaak kijkt een virusscanner er net even in) en dan steeds rustiger.
type uitstel struct {
	keer int
	tot  time.Time
}

var wieHeeft = func(string) string { return "" }

func (p *Paar) nietGelukt(t *taak, u uitslag) {
	if t.soort == leegt { // bijvoorbeeld omdat iemand het net open heeft
		w := p.nietLeeg[t.merk.ID]
		log.Printf("TIJDELIJK ruimte vrijmaken, %s: %v %d %s", t.toon_, u.err, w.keer, func() string {
			if os.Getenv("EC_PROEF") == "cloud2" {
				return wieHeeft(t.pad)
			}
			return ""
		}())
		p.nietLeeg[t.merk.ID] = uitstel{keer: w.keer + 1, tot: p.nu().Add(min(5*time.Second<<min(2*w.keer, 10), 15*time.Minute))}
		if errors.Is(u.err, errAndersDan) { // de inhoud veranderde, maar de datum niet: dan rekenen we hem opnieuw uit en gaat hij naar de cloud
			if e := p.g.alles[t.merk.ID]; e != nil {
				x := *e
				x.Mtime = 0
				p.g.Zet(x)
			}
			delete(p.hashes, p.afdruk2(t))
		}
		return
	}
	var f *cloud.Fout
	switch {
	case !errors.As(u.err, &f):
		p.foutSchijf(t.sleutel, t.toon_, u.err)
	case t.wees:
		p.misser(t.sleutel, t.toon_, "leeg", "", 30*time.Minute)
	default:
		p.foutCloud(t.sleutel, t.toon_, u.err)
	}
}

// ruimLeeg: wat in de cloud weg is ging hier net naar de verborgen map. Een leeg bestand heeft daar geen zin: openen kan niet meer.
func (p *Paar) ruimLeeg(n *Knoop, pad string) {
	if p.s == nil {
		return
	}
	leeg := false
	for _, k := range n.kinderen {
		p.ruimLeeg(k, filepath.Join(pad, k.naam))
		leeg = true
	}
	if n.soort == bestand && n.leeg {
		d, err := p.kijk(pad)
		leeg = err == nil && d.leeg
	}
	if leeg {
		os.Remove(pad) // een map waar nog iets in zit blijft
	}
}

// tel wat er in het venster komt.
func (r *ronde) tel() {
	p := r.p
	p.toe.Leeg, p.toe.LeegBytes, p.toe.Vast = 0, 0, []int64{}
	if p.s == nil {
		return
	}
	if r.wortel.vast {
		p.toe.Vast = append(p.toe.Vast, p.Map)
	}
	r.alles(func(n *Knoop) {
		if n.leeg {
			p.toe.Leeg++
			p.toe.LeegBytes += n.grootte
		}
		if n.soort == mapje && n.vast && n.e != nil && !r.hoortHier(n.ouder) {
			p.toe.Vast = append(p.toe.Vast, n.e.ID)
		}
	})
	for id, hoe := range p.g.wensen {
		if hoe == Vrijmaken {
			continue
		}
		p.toe.Vast = slices.DeleteFunc(p.toe.Vast, func(x int64) bool { return x == id })
		if hoe == AltijdHier {
			p.toe.Vast = append(p.toe.Vast, id)
		}
	}
}

type pin uint8

// Dezelfde nummers als Windows (CF_PIN_STATE).
const (
	pinGeen pin = iota
	pinVast     // altijd op dit apparaat
	pinLos      // ruimte vrijmaken
)

func (c cloudstand) pin() pin {
	switch {
	case c.vast:
		return pinVast
	case c.los:
		return pinLos
	}
	return pinGeen
}
