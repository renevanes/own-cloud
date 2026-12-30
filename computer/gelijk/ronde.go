package gelijk

import (
	"context"
	"errors"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"time"

	"eigencloud/computer/cloud"
)

// Een bestand waar net nog in geschreven is laten we even met rust.
const rustig = 2 * time.Second

// Veel programma's bewaren door weg te gooien en opnieuw te maken. Pas na een paar tellen is iets echt weg.
const echtWeg = 5 * time.Second

type ronde struct {
	p         *Paar
	ctx       context.Context
	wortel    *Knoop
	plek      map[int64]*Knoop
	onbekend  map[int64]bool // staat in een map die we niet konden lezen
	misschien map[int64]bool // is hier weg, maar er is een nieuw bestand dat het zou kunnen zijn
	zonder    map[int64]bool
	taken     []*taak
	n         int  // hoeveel er gedaan is
	vers      bool // de cloud bleek anders dan we dachten: meteen nog een ronde
	stop      error
	klem      []int64  // wacht in de cloud op een plek
	klemHier  []*Knoop // staat hier in de weg
	alleen    int
	vragen    []Vraag
	diep      int
	begin     time.Time
	anders    map[*Knoop]map[string]*Knoop
	verschil  [2][]verschil // aan één kant veranderd: naar de cloud, en naar deze computer
}

// Ronde legt beide kanten naast elkaar en doet wat kan. Wat tijd kost (inhoud halen en sturen) komt in de rij; Neem en Klaar doen de rest.
// Een fout betekent dat het paar nu niet verder kan; `straks` is wanneer een nieuwe ronde zin heeft, ook zonder dat er iets verandert.
func (p *Paar) Ronde(ctx context.Context) (straks time.Duration, err error) {
	defer func() { p.meld(err) }()
	if p.Licht && p.s == nil {
		return 0, ErrKanNietLeeg
	}
	p.straks = time.Time{}
	if err := p.verwerk(); err != nil {
		return 0, err
	}
	if p.tegen.After(p.nu()) {
		p.opnieuw(p.tegen)
	}
	if err := p.onzeMap(); err != nil {
		return 0, err
	}
	a, err := p.wolk.Boom(ctx, p.Map, p.boom.Vingers())
	if err != nil {
		if c := cloud.Code(err); c == 404 || c == 403 {
			return 0, ErrCloudWeg
		}
		return 0, err
	}
	if err := p.boom.Verwerk(a); err != nil {
		p.boom = cloud.NieuweBoom()
		return 0, err
	}
	if a.Laatste < p.g.hoogst || p.teruggezet() {
		// De cloud staat terug op een eerder moment. Wat er sindsdien bij kwam is daar niet weggegooid: alles samenvoegen.
		p.g.leeg()
		p.g.schrijfHeel()
	}
	p.g.ZetHoogst(a.Laatste)
	p.schrijven = a.Schrijven
	p.mu.Lock()
	p.toe.Naam = a.Naam
	zonder := slices.Clone(p.Zonder)
	p.mu.Unlock()
	if err := p.herstelPark(); err != nil {
		return 0, err
	}
	r := &ronde{p: p, ctx: ctx, plek: map[int64]*Knoop{}, onbekend: map[int64]bool{}, misschien: map[int64]bool{}, zonder: map[int64]bool{}, begin: p.nu(), anders: map[*Knoop]map[string]*Knoop{}}
	if r.wortel, err = p.lees(); err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return 0, ErrMapWeg
		}
		return 0, err
	}
	// Tijdens het lezen kan de schijf losgeraakt zijn.
	if err := p.onzeMap(); err != nil {
		return 0, err
	}
	r.zoekThuis()
	r.nietHier(zonder)
	for r.diep = 0; r.diep < 60 && r.stop == nil; r.diep++ {
		was := r.n
		r.klem, r.klemHier = nil, nil
		r.opruimen()
		r.herken()
		r.zoekOpInhoud()
		r.mappenNaarCloud(r.wortel)
		r.mappenHierheen(p.Map, r.wortel)
		r.verplaatsInCloud()
		r.verplaatsHier(p.Map)
		r.gooiWeg()
		if r.n == was && !r.uitDeKlem() {
			break
		}
		if p.nu().Sub(r.begin) > 20*time.Second {
			r.vers = true
			break
		}
	}
	if r.stop == nil {
		r.wensen()
		r.inhoud()
	}
	r.leegPark()
	p.ruimOp()
	if e := p.g.Bewaar(); e != nil && r.stop == nil {
		r.stop = e
	}
	p.mu.Lock()
	if r.stop == nil {
		sorteer(r.taken)
		p.taken = r.taken
	} else {
		p.taken = nil
	}
	for k, m := range p.mis {
		// Of we een map mogen lezen en of een leeg bestand er nog staat zien we elke ronde opnieuw; daar hoeven we niet op te wachten.
		over := !m.Tot.After(p.nu()) || (m.Code == "nietlezen" || m.Code == "leeg") && r.stop == nil
		if over && !m.net && p.loopt[k] == nil && !slices.ContainsFunc(p.taken, func(t *taak) bool { return t.sleutel == k }) {
			delete(p.mis, k) // opnieuw geprobeerd en gelukt, of niet meer nodig
		}
		m.net = false
	}
	bytes := int64(0)
	for _, t := range p.taken {
		if t.soort != leegt {
			bytes += t.grootte
		}
	}
	for k, t := range p.loopt {
		if !slices.ContainsFunc(p.taken, func(x *taak) bool { return x.sleutel == k }) && t.soort != leegt {
			bytes += t.grootte
		}
	}
	p.toe.Bestanden, p.toe.Lezen, p.toe.AlleenHier, p.toe.Vragen = p.g.bestand, !p.schrijven, r.alleen, r.vragen
	p.toe.Wachten, p.toe.Bytes = len(p.taken)+len(p.loopt), bytes
	r.tel()
	p.toe.Missers = p.toe.Missers[:0:0]
	for _, m := range p.mis {
		if m.Code != "anders" || m.keer > 5 {
			p.toe.Missers = append(p.toe.Missers, *m)
		}
	}
	slices.SortFunc(p.toe.Missers, func(a, b Misser) int { return strings.Compare(a.Pad, b.Pad) })
	stil := len(p.taken) == 0 && len(p.loopt) == 0 && p.straks.IsZero() && !r.vers
	if stil {
		p.houdt = false
	}
	p.toe.Gelijk = stil && r.stop == nil && len(p.mis) == 0 && len(r.vragen) == 0
	if p.toe.Gelijk {
		p.toe.Eerst = false
	}
	p.mu.Unlock()
	if r.stop != nil {
		return 0, r.stop
	}
	for _, m := range p.mis {
		p.opnieuw(m.Tot)
	}
	switch {
	case r.vers:
		return time.Second, nil
	case p.straks.IsZero():
		return 0, nil
	default:
		return max(p.straks.Sub(p.nu()), 50*time.Millisecond), nil
	}
}

// teruggezet: een nummer dat we kennen is nu iets anders. Nummers worden nooit twee keer uitgedeeld, behalve na het terugzetten van een back-up.
func (p *Paar) teruggezet() bool {
	for id, e := range p.g.alles {
		if c, ok := p.boom.Geef(id); ok && (c.Gemaakt != e.Gemaakt || c.Map != e.Map) {
			return true
		}
	}
	return false
}
func (p *Paar) meld(err error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.toe.Probleem = ""
	if err != nil {
		p.toe.Gelijk = false
	}
	for _, e := range []error{ErrMapWeg, ErrAndereMap, ErrCloudWeg, ErrGeenPlek, ErrKanNietLeeg} {
		if errors.Is(err, e) {
			p.toe.Probleem = e.Error()
		}
	}
	if p.toe.Probleem == "" && err != nil && schijfVol(err) {
		p.toe.Probleem = "schijfvol"
	}
	if p.toe.Probleem == "" && p.houdt {
		p.toe.Probleem = "tegen"
	}
}
func (p *Paar) opnieuw(t time.Time) {
	if p.straks.IsZero() || t.Before(p.straks) {
		p.straks = t
	}
}

// ───────── Wie is wie ─────────

func (r *ronde) zet(n *Knoop, e *Basis) { n.e = e; r.plek[e.ID] = n }
func (r *ronde) mapKnoop(id int64) *Knoop {
	if id == r.p.Map {
		return r.wortel
	}
	return r.plek[id]
}

// Het nummer in de cloud van de map waar iets hier in staat; ok = die map kennen we.
func (r *ronde) ouderVan(n *Knoop) (int64, bool) {
	if n.ouder == r.wortel {
		return r.p.Map, true
	}
	if n.ouder == nil || n.ouder.e == nil {
		return 0, false
	}
	return n.ouder.e.ID, true
}

// zoekThuis zoekt bij alles wat we kennen waar het nu op deze computer staat.
func (r *ronde) zoekThuis() {
	g, p := r.p.g, r.p
	var kwijt []*Basis
	type plek struct {
		e *Basis
		k *Knoop
	}
	var opPlek []plek // een ander bestand op de plek van een leeg bestand
	var loop func(int64, *Knoop, bool)
	loop = func(id int64, n *Knoop, onbekend bool) {
		for _, e := range opNummer(g.in[id]) {
			var k *Knoop
			if n != nil && !n.dicht {
				k = n.kinderen[p.sleutel(e.Lokaal)]
				if k != nil && (k.e != nil || !past(k, e) || k.leeg && !r.hoortBij(k, e)) {
					k = nil
				}
			}
			weet := onbekend || n != nil && n.dicht
			switch {
			case k != nil && e.Hol != 0 && !k.leeg && !(p.inodes && k.inode == e.Inode):
				opPlek = append(opPlek, plek{e, k}) // het lege bestand kan ergens anders staan
				kwijt = append(kwijt, e)
			case k != nil:
				r.zet(k, e)
			case weet:
				r.onbekend[e.ID] = true
			default:
				kwijt = append(kwijt, e)
			}
			if e.Map {
				loop(e.ID, k, weet)
			}
		}
	}
	loop(p.Map, r.wortel, false)
	for _, id := range slices.Sorted(maps.Keys(g.alles)) { // de map waar het in stond kennen we niet meer
		if e := g.alles[id]; e.Ouder != p.Map && g.alles[e.Ouder] == nil {
			kwijt = append(kwijt, e)
			loop(id, nil, false)
		}
	}
	if len(kwijt) == 0 {
		clear(p.vermist)
		return
	}
	// Verplaatst op deze computer? Dan is het nummer op de schijf hetzelfde gebleven.
	if p.inodes {
		los := map[uint64]*Knoop{}
		r.alles(func(n *Knoop) {
			if n.e == nil && n.inode != 0 && n.soort != ander {
				los[n.inode] = n
			}
		})
		for _, e := range kwijt {
			n := los[e.Inode]
			if n == nil || n.e != nil || e.Inode == 0 || r.plek[e.ID] != nil || !past(n, e) || !e.Map && (n.grootte != e.Grootte || n.mtime != e.Mtime) || e.Map && !r.zelfdeMap(n, e) {
				continue
			}
			r.zet(n, e)
			if e.Map {
				loop(e.ID, n, false)
			}
		}
	}
	r.zoekLeeg(kwijt)
	for _, x := range opPlek {
		if r.plek[x.e.ID] == nil && x.k.e == nil && !r.buiten(x.e) {
			r.zet(x.k, x.e)
		}
	}
	nu := map[int64]time.Time{}
	for _, e := range kwijt {
		if r.plek[e.ID] == nil && !r.onbekend[e.ID] {
			nu[e.ID] = p.nu()
			if t, ok := p.vermist[e.ID]; ok {
				nu[e.ID] = t
			}
		}
	}
	p.vermist = nu
}
func past(n *Knoop, e *Basis) bool {
	return n.soort == bestand && !e.Map || n.soort == mapje && e.Map
}

// Nummers op de schijf worden hergebruikt. Een map is pas dezelfde als er ook iets in zit wat we kennen.
func (r *ronde) zelfdeMap(n *Knoop, e *Basis) bool {
	in := r.p.g.in[e.ID]
	if len(in) == 0 {
		return len(n.kinderen) == 0
	}
	for _, k := range in {
		if x := n.kinderen[r.p.sleutel(k.Lokaal)]; x != nil && past(x, k) {
			return true
		}
	}
	return false
}
func opNummer(m map[int64]*Basis) []*Basis {
	return slices.SortedFunc(maps.Values(m), func(a, b *Basis) int { return int(a.ID - b.ID) })
}

// alles loopt van boven naar beneden langs alles op deze computer.
func (r *ronde) alles(doe func(*Knoop)) {
	var loop func(*Knoop)
	loop = func(n *Knoop) {
		for _, k := range n.opRij() {
			doe(k)
			if k.soort == mapje {
				loop(k)
			}
		}
	}
	loop(r.wortel)
}

// Verplaatst naar een andere schijf en terug, of gekopieerd en het origineel weg: dezelfde inhoud is hetzelfde bestand.
func (r *ronde) zoekOpInhoud() {
	clear(r.misschien)
	zoek := map[int64][]*Basis{}
	for id := range r.p.vermist {
		e := r.p.g.alles[id]
		if e != nil && !e.Map && e.Grootte > 0 && r.plek[id] == nil && r.zie(id) {
			zoek[e.Grootte] = append(zoek[e.Grootte], e)
		}
	}
	if len(zoek) == 0 {
		return
	}
	r.alles(func(n *Knoop) {
		l := zoek[n.grootte]
		if n.soort != bestand || n.e != nil || n.leeg || len(l) == 0 || r.loopt(n) {
			return
		}
		sha, ok := r.sha(n)
		if !ok {
			for _, e := range l {
				r.misschien[e.ID] = true
			}
			return
		}
		slices.SortFunc(l, func(a, b *Basis) int { return int(a.ID - b.ID) })
		for i, e := range l {
			if e.Sha == sha {
				r.zet(n, e)
				delete(r.p.vermist, e.ID)
				zoek[n.grootte] = slices.Delete(l, i, i+1)
				r.n++
				return
			}
		}
	})
}

// ───────── Wat staat er in de cloud ─────────

// zichtbaar: hoort dit op deze computer?
func (r *ronde) zichtbaar(c cloud.Rij) bool {
	for i := 0; ; i++ {
		if Negeer(c.Naam) || r.zonder[c.ID] || i > 250 {
			return false
		}
		if c.Ouder == r.p.Map {
			return true
		}
		o, ok := r.p.boom.Geef(c.Ouder)
		if !ok || !o.Map {
			return false
		}
		c = o
	}
}
func (r *ronde) zie(id int64) bool { _, ok := r.rij(id); return ok }
func (r *ronde) rij(id int64) (cloud.Rij, bool) {
	c, ok := r.p.boom.Geef(id)
	return c, ok && r.zichtbaar(c)
}

// Wat er in een map in de cloud staat en hier hoort.
func (r *ronde) in(id int64) []cloud.Rij {
	return slices.DeleteFunc(r.p.boom.In(id), func(c cloud.Rij) bool { return Negeer(c.Naam) || r.zonder[c.ID] })
}
func (r *ronde) onderIn(wat, map_ int64) bool { // staat `wat` in de cloud ergens onder `map_`, of is het hetzelfde?
	for i := 0; i < 250; i++ {
		if wat == map_ {
			return true
		}
		c, ok := r.p.boom.Geef(wat)
		if !ok {
			return false
		}
		wat = c.Ouder
	}
	return true
}

// Verplaatst hier, verplaatst in de cloud.
func (r *ronde) hierWeg(e *Basis, n *Knoop) bool {
	o, ok := r.ouderVan(n)
	return !ok || o != e.Ouder || n.naam != e.Lokaal || e.Nog
}
func cloudWeg(e *Basis, c cloud.Rij) bool { return c.Ouder != e.Ouder || c.Naam != e.Naam }

func (r *ronde) vergeet(id int64) {
	if n := r.plek[id]; n != nil {
		n.e = nil
		delete(r.plek, id)
	}
	delete(r.p.vermist, id)
	r.p.g.Weg(id)
}

// vergeetAlles: ook wat er volgens ons geheugen onder zat, voor zover dat niet ergens anders staat.
func (r *ronde) vergeetAlles(id int64) {
	for _, k := range opNummer(r.p.g.in[id]) {
		if r.plek[k.ID] == nil || r.plek[k.ID].in(r.plek[id]) {
			r.vergeetAlles(k.ID)
		}
	}
	r.vergeet(id)
}

func (r *ronde) opruimen() {
	p, g := r.p, r.p.g
	for _, id := range slices.Sorted(maps.Keys(g.alles)) {
		e := g.alles[id]
		if r.onbekend[id] {
			continue
		}
		c, ok := r.rij(id)
		if ok && (c.Gemaakt != e.Gemaakt || c.Map != e.Map) {
			r.vergeet(id) // hetzelfde nummer, maar iets anders
			r.n++
			continue
		}
		if !ok && (r.plek[id] == nil || e.Gaat) { // Gaat: dat deden we zelf, omdat het hier weg was. Dan zegt het niets over wat hier nu staat.
			r.vergeet(id)
			r.n++
			continue
		}
		if ok && e.Gaat && r.plek[id] != nil {
			x := *e
			x.Gaat = false
			e = p.g.Zet(x)
			r.plek[id].e = e
		}
		if ok && e.Komt != "" && c.Sha == e.Komt && c.Sha != e.Sha { // die versie is van ons; alleen het antwoord kwam nooit aan
			x := *e
			x.Sha, x.Komt, x.Mtime = e.Komt, "", 0
			e = p.g.Zet(x)
			if n := r.plek[id]; n != nil {
				n.e = e
			}
		}
	}
	// In de cloud weggegooid en onder dezelfde naam opnieuw gemaakt: dat is een nieuwe versie, geen verdwenen bestand.
	var loop func(int64, *Knoop)
	loop = func(id int64, n *Knoop) {
		if n == nil || n.dicht {
			return
		}
		for _, c := range r.in(id) {
			if g.alles[c.ID] == nil {
				if o := n.kinderen[r.p.sleutel(lokaleNaam(c.Naam, r.p.systeem))]; o != nil && o.e != nil && o.e.Map == c.Map && !r.loopt(o) && !r.p.boom.Heeft(o.e.ID) && !r.hierWeg(o.e, o) {
					oud := *o.e
					r.vergeet(oud.ID)
					nieuw := oud
					nieuw.ID, nieuw.Ouder, nieuw.Naam, nieuw.Gemaakt, nieuw.Nog = c.ID, c.Ouder, c.Naam, c.Gemaakt, false
					r.zet(o, g.Zet(nieuw))
					for _, k := range opNummer(g.in[oud.ID]) {
						x := *k
						x.Ouder = c.ID
						nk := g.Zet(x)
						if kn := r.plek[k.ID]; kn != nil {
							kn.e = nk
						}
					}
					r.n++
				}
			}
			if c.Map && r.plek[c.ID] != nil {
				loop(c.ID, r.plek[c.ID])
			}
		}
	}
	loop(r.p.Map, r.wortel)
}

// ───────── Mappen maken ─────────

// tegenhanger zoekt in een map in de cloud wat dezelfde plek wil als iets hier. Precies dezelfde naam gaat voor.
func (r *ronde) tegenhanger(id int64, n *Knoop) (cloud.Rij, bool) {
	var uit cloud.Rij
	naam, sleutel, ok := cloudNaam(n.naam), r.p.sleutel(nfc(n.naam)), false
	for _, c := range r.p.boom.In(id) {
		if Negeer(c.Naam) {
			continue
		}
		if c.Naam == naam {
			return c, true
		}
		if !ok && r.p.sleutel(lokaleNaam(c.Naam, r.p.systeem)) == sleutel {
			uit, ok = c, true
		}
	}
	return uit, ok
}

func (r *ronde) mappenNaarCloud(m *Knoop) {
	for _, n := range m.opRij() {
		if r.stop != nil {
			return
		}
		if n.soort != mapje {
			continue
		}
		if n.e == nil && !n.dicht {
			r.mapNaarCloud(n)
		}
		r.mappenNaarCloud(n)
	}
}
func (r *ronde) mapNaarCloud(n *Knoop) {
	p := r.p
	ouder, ok := r.ouderVan(n)
	if !ok || ouder != p.Map && !r.zie(ouder) || !r.mag(sleutelPad(p.toon(n))) {
		return
	}
	if c, er := r.tegenhanger(ouder, n); er {
		t := p.g.alles[c.ID]
		switch {
		case r.zonder[c.ID]:
			r.opzij(n) // zo'n map staat al in de cloud en hoort niet op deze computer
		case t == nil && c.Map:
			r.zet(n, p.g.Zet(basisVan(c, n)))
			r.n++
		case t == nil:
			r.opzij(n)
		case r.onbekend[t.ID]:
		case r.plek[t.ID] == nil && t.Map && r.p.schrijven: // onder een andere naam opnieuw gemaakt
			r.zet(n, t)
			delete(p.vermist, t.ID)
			r.n++
		case r.plek[t.ID] == nil: // gaat zo weg in de cloud
		case r.hierWeg(t, r.plek[t.ID]) && !cloudWeg(t, c) && p.schrijven: // maakt zo plaats, tenzij het zelf in deze map moet
			r.klem = append(r.klem, t.ID)
		default:
			r.opzij(n)
		}
		return
	}
	if !p.schrijven {
		return
	}
	c, err := p.wolk.Map(r.ctx, ouder, cloudNaam(n.naam))
	if err != nil {
		r.foutCloud(sleutelPad(p.toon(n)), p.toon(n), err)
		return
	}
	if p.g.alles[c.ID] != nil || c.Ouder != ouder {
		r.vers = true
		return
	}
	p.boom.Zet(c)
	r.zet(n, p.g.Zet(basisVan(c, n)))
	r.n++
}
func basisVan(c cloud.Rij, n *Knoop) Basis {
	return Basis{ID: c.ID, Ouder: c.Ouder, Naam: c.Naam, Lokaal: n.naam, Map: c.Map, Sha: c.Sha, Grootte: n.grootte, Mtime: n.mtime, Inode: n.inode, Gemaakt: c.Gemaakt}
}

func (r *ronde) mappenHierheen(id int64, m *Knoop) {
	p := r.p
	for _, c := range r.in(id) {
		if r.stop != nil {
			return
		}
		if !c.Map {
			continue
		}
		if p.g.alles[c.ID] == nil && m != nil && !m.dicht && m.ouder != p.park && r.mag(sleutelID(c.ID)) {
			naam, bez := r.vrijVoor(m, c, nil)
			switch {
			case bez != nil && bez.e == nil && bez.soort == mapje:
				r.zet(bez, p.g.Zet(basisVan(c, bez)))
				r.n++
			case bez != nil && bez.e == nil:
				r.opzij(bez)
			case bez != nil: // maakt zo plaats, tenzij het zelf in deze map moet
				if bc, ok := r.rij(bez.e.ID); (ok && (cloudWeg(bez.e, bc) || !p.schrijven) || !ok && r.moetEruit(bez)) && !r.loopt(bez) {
					r.klemHier = append(r.klemHier, bez)
				}
			default:
				n := &Knoop{ouder: m, naam: naam, soort: mapje, kinderen: map[string]*Knoop{}}
				err := os.Mkdir(p.padVan(n), 0o777)
				var d ding
				if err == nil {
					d, err = kijk(p.padVan(n))
				}
				if err != nil {
					r.foutSchijf(sleutelID(c.ID), p.toon(n), err)
					continue
				}
				n.mtime, n.inode = d.mtime, d.inode
				m.kinderen[p.sleutel(naam)] = n
				r.zet(n, p.g.Zet(basisVan(c, n)))
				r.n++
			}
		}
		r.mappenHierheen(c.ID, r.plek[c.ID])
	}
}

// moetEruit: deze map gaat hier weg, maar er zit nog iets in dat ergens anders heen moet.
func (r *ronde) moetEruit(m *Knoop) bool {
	for _, k := range m.kinderen {
		if k.e != nil && r.zie(k.e.ID) || r.moetEruit(k) {
			return true
		}
	}
	return false
}

// vrijVoor kiest de naam op deze computer voor iets uit de cloud. Staat daar al iets dat plaats kan maken, dan geeft het dat terug.
func (r *ronde) vrijVoor(m *Knoop, c cloud.Rij, zelf *Knoop) (string, *Knoop) {
	p := r.p
	naam := lokaleNaam(c.Naam, r.p.systeem)
	if zelf != nil && zelf.e != nil && zelf.e.Naam == c.Naam {
		naam = zelf.e.Lokaal
	}
	eerst := naam
	for i := 2; ; i++ {
		o := m.kinderen[p.sleutel(naam)]
		if o == nil && i == 2 {
			o = r.andersGeschreven(m, c.Naam)
		}
		if o == nil || o == zelf {
			return naam, nil
		}
		blijft := o.soort == ander
		if o.e != nil {
			if oc, ok := r.rij(o.e.ID); ok && oc.Ouder == c.Ouder {
				hoort := lokaleNaam(oc.Naam, r.p.systeem)
				if oc.Naam == o.e.Naam {
					hoort = o.e.Lokaal
				}
				blijft = p.sleutel(hoort) == p.sleutel(naam)
			}
		}
		if !blijft {
			return naam, o
		}
		naam = genummerd(eerst, i)
	}
}

// andersGeschreven vindt iets nieuws op deze computer dat in de cloud precies deze naam zou krijgen, maar hier net anders heet: een letter
// met een los accent, of een spatie aan het eind.
func (r *ronde) andersGeschreven(m *Knoop, naam string) *Knoop {
	l, ok := r.anders[m]
	if !ok {
		l = map[string]*Knoop{}
		for _, k := range m.kinderen {
			if s := cloudNaam(k.naam); s != k.naam && k.e == nil {
				l[s] = k
			}
		}
		r.anders[m] = l
	}
	if k := l[naam]; k != nil && k.e == nil && k.ouder == m && cloudNaam(k.naam) == naam {
		return k
	}
	return nil
}

// opzij: twee dingen willen dezelfde plek. Dat van deze computer krijgt een naam die zegt waar het vandaan komt, en blijft bestaan.
func (r *ronde) opzij(n *Knoop) bool {
	p := r.p
	if n.soort == bestand && p.nu().Sub(time.Unix(0, n.mtime)).Abs() < rustig {
		p.opnieuw(p.nu().Add(rustig))
		return false
	}
	pad := p.toon(n)
	naam := p.andereNaam(n)
	if err := p.nogZo(n); err != nil {
		r.foutSchijf(sleutelPad(pad), pad, err)
		return false
	}
	if err := verplaats(p.padVan(n), filepath.Join(p.padVan(n.ouder), naam)); err != nil {
		r.foutSchijf(sleutelPad(pad), pad, err)
		return false
	}
	if n.e != nil {
		r.vergeet(n.e.ID)
	}
	r.verhang(n, n.ouder, naam)
	p.gebeurd("versies", p.toon(n))
	r.n++
	return true
}
func (p *Paar) andereNaam(n *Knoop) string {
	g := p.regels()
	van := "andere versie van "
	if g.Engels {
		van = "other version from "
	}
	wie := vensterTekens.ReplaceAllString(g.Computer, "_")
	if r := []rune(wie); len(r) > 30 {
		wie = string(r[:30])
	}
	for i := 1; ; i++ {
		s := " (" + van + strings.TrimSpace(wie) + " " + p.nu().Format("2006-01-02")
		if i > 1 {
			s += " " + strconv.Itoa(i)
		}
		naam := inkorten(n.naam, s+")")
		if n.soort == mapje {
			naam = n.naam + s + ")"
			for len(naam) > langste {
				naam = inkorten(n.naam, s+")")
			}
		}
		if n.ouder.kinderen[p.sleutel(naam)] == nil {
			return naam
		}
	}
}
func (r *ronde) verhang(n, naar *Knoop, naam string) {
	if n.ouder != nil && n.ouder != r.p.park {
		delete(n.ouder.kinderen, r.p.sleutel(n.naam))
	}
	n.ouder, n.naam = naar, naam
	if naar != r.p.park {
		naar.kinderen[r.p.sleutel(naam)] = n
	}
}

// ───────── Verplaatsen ─────────

func (r *ronde) verplaatsInCloud() {
	p := r.p
	if !p.schrijven {
		return
	}
	for _, id := range slices.Sorted(maps.Keys(r.plek)) {
		if r.stop != nil {
			return
		}
		n := r.plek[id]
		if n == nil || n.e == nil {
			continue
		}
		e := n.e
		c, ok := r.rij(id)
		if !ok || !r.hierWeg(e, n) || cloudWeg(e, c) || n.ouder == p.park || r.loopt(n) || !r.mag(sleutelID(id)) {
			continue
		}
		naar, ok := r.ouderVan(n)
		if !ok || naar != p.Map && !r.zie(naar) || r.onderIn(naar, id) {
			continue // de map moet er eerst komen, of dit kan niet (dan gaat het hier terug)
		}
		naam := cloudNaam(n.naam)
		if n.naam == e.Lokaal && !e.Nog {
			naam = e.Naam
		}
		if naar != c.Ouder || naam != c.Naam {
			if o, er := r.opNaam(naar, naam); er && o.ID != id {
				t := p.g.alles[o.ID]
				if t != nil && !r.onbekend[t.ID] && (r.plek[t.ID] == nil || r.hierWeg(t, r.plek[t.ID])) && !cloudWeg(t, o) {
					r.klem = append(r.klem, id) // maakt zo plaats
				} else {
					r.opzijMet(n)
				}
				continue
			}
			if !r.stuurVerplaats(n, naar, naam) {
				continue
			}
			c, _ = p.boom.Geef(id)
			p.gebeurd("verplaatst", p.toon(n))
		}
		x := *e
		x.Ouder, x.Naam, x.Lokaal, x.Nog = c.Ouder, c.Naam, n.naam, false
		n.e = p.g.Zet(x)
		r.n++
	}
}
func (r *ronde) stuurVerplaats(n *Knoop, naar int64, naam string) bool {
	c, err := r.p.wolk.Verplaats(r.ctx, n.e.ID, naar, naam)
	if err != nil {
		r.foutCloud(sleutelID(n.e.ID), r.p.toon(n), err)
		return false
	}
	r.p.boom.Zet(c)
	return true
}
func (r *ronde) opNaam(id int64, naam string) (cloud.Rij, bool) {
	for _, c := range r.p.boom.In(id) {
		if c.Naam == naam {
			return c, true
		}
	}
	return cloud.Rij{}, false
}

// opzijMet geeft iets dat hier verplaatst is een andere naam, en houdt vast welk bestand in de cloud het is.
func (r *ronde) opzijMet(n *Knoop) {
	e := *n.e
	if r.opzij(n) {
		r.zet(n, r.p.g.Zet(e))
	}
}

// uitDeKlem: twee dingen wachten op elkaars plek. Eén gaat hier even apart, of krijgt in de cloud even een andere naam.
func (r *ronde) uitDeKlem() bool {
	for _, n := range r.klemHier {
		if n.e != nil && n.ouder != r.p.park && r.parkeer(n) {
			return true
		}
	}
	for _, id := range r.klem {
		n := r.plek[id]
		if n == nil || n.e == nil {
			continue
		}
		c, ok := r.rij(id)
		if !ok || n.e.Nog || !r.mag(sleutelID(id)) {
			continue
		}
		naar, ok := r.ouderVan(n)
		if !ok || naar != r.p.Map && !r.zie(naar) || r.onderIn(naar, id) {
			naar = c.Ouder
		}
		if !r.stuurVerplaats(n, naar, inkorten(cloudNaam(n.naam), " ("+strconv.FormatInt(id, 10)+")")) {
			continue
		}
		c, _ = r.p.boom.Geef(id)
		x := *n.e
		x.Ouder, x.Naam, x.Lokaal, x.Nog = c.Ouder, c.Naam, n.naam, true
		n.e = r.p.g.Zet(x)
		r.n++
		return true
	}
	return false
}

// verplaatsHier: wat in de cloud verplaatst of hernoemd is. Van boven naar beneden, dan staat de map waar iets in moet er al.
func (r *ronde) verplaatsHier(map_ int64) {
	p := r.p
	for _, c := range r.in(map_) {
		if r.stop != nil {
			return
		}
		if n := r.plek[c.ID]; n != nil && n.e != nil {
			cloudWint := cloudWeg(n.e, c) || n.ouder == p.park
			if !cloudWint && r.hierWeg(n.e, n) {
				o, ok := r.ouderVan(n)
				cloudWint = !p.schrijven || ok && r.onderIn(o, c.ID)
			}
			if cloudWint && !r.loopt(n) && r.mag(sleutelID(c.ID)) {
				r.zetNeer(n, c)
			}
		}
		if c.Map {
			r.verplaatsHier(c.ID)
		}
	}
}
func (r *ronde) zetNeer(n *Knoop, c cloud.Rij) {
	p := r.p
	m := r.mapKnoop(c.Ouder)
	if m == nil || m.dicht || m.in(n) || m.ouder == p.park {
		return
	}
	naam, bez := r.vrijVoor(m, c, n)
	if bez != nil {
		switch {
		case r.loopt(bez):
			return
		case n.in(bez): // moet eruit voordat de map zelf plaats kan maken
			r.klemHier = append(r.klemHier, n)
			return
		case bez.e == nil:
			if !r.opzij(bez) {
				return
			}
		default:
			bc, ok := r.rij(bez.e.ID)
			if !ok || !cloudWeg(bez.e, bc) && p.schrijven || !r.parkeer(bez) {
				return
			}
		}
	}
	if n.ouder != m || n.naam != naam {
		van := p.padVan(n)
		naar := filepath.Join(p.padVan(m), naam)
		if err := p.nogZo(n); err != nil {
			r.foutSchijf(sleutelID(c.ID), p.toon(n), err)
			return
		}
		var err error
		if n.ouder == m && p.sleutel(n.naam) == p.sleutel(naam) {
			err = os.Rename(van, naar) // alleen hoofdletters
		} else {
			err = verplaats(van, naar)
		}
		if err != nil {
			r.foutSchijf(sleutelID(c.ID), p.toon(n), err)
			return
		}
		if n.ouder == p.park {
			os.Remove(filepath.Dir(van))
		}
		r.verhang(n, m, naam)
		p.gebeurd("verplaatst", p.toon(n))
	}
	x := *n.e
	x.Ouder, x.Naam, x.Lokaal, x.Nog = c.Ouder, c.Naam, naam, false
	n.e = p.g.Zet(x)
	r.n++
}

// parkeer zet iets heel even in de verborgen map, omdat iets anders zijn plek nodig heeft. Valt de computer precies dan uit, dan zet
// herstelPark het terug.
func (n *Knoop) parkeernaam() string { return strconv.FormatUint(n.inode, 10) }
func (r *ronde) parkeer(n *Knoop) bool {
	p := r.p
	if p.nogZo(n) != nil {
		return false
	}
	dir := p.eigen("onderweg", n.parkeernaam())
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return false
	}
	if err := verplaats(p.padVan(n), filepath.Join(dir, n.naam)); err != nil {
		os.Remove(dir)
		r.foutSchijf(sleutelID(n.e.ID), p.toon(n), err)
		return false
	}
	r.verhang(n, p.park, n.naam)
	r.n++
	return true
}
func (p *Paar) herstelPark() error {
	dirs, err := os.ReadDir(p.eigen("onderweg"))
	if errors.Is(err, fs.ErrNotExist) {
		return os.MkdirAll(p.eigen("onderweg"), 0o755)
	}
	if err != nil {
		return err
	}
	for _, d := range dirs {
		in, err := os.ReadDir(p.eigen("onderweg", d.Name()))
		if err != nil {
			return err
		}
		for _, f := range in {
			for i := 1; ; i++ {
				naam := f.Name()
				if i > 1 {
					naam = genummerd(naam, i)
				}
				err := verplaats(p.eigen("onderweg", d.Name(), f.Name()), filepath.Join(p.Pad, naam))
				if errors.Is(err, fs.ErrExist) && i < 1000 {
					continue
				}
				if err != nil {
					return err
				}
				break
			}
		}
		os.Remove(p.eigen("onderweg", d.Name()))
	}
	return nil
}
func (r *ronde) leegPark() {
	for _, n := range r.plek {
		if n.ouder == r.p.park {
			r.vers = true
			r.p.herstelPark()
			return
		}
	}
}

// ───────── Weggooien ─────────

const (
	weg = iota
	houden
	wachten
)

// Een map is hier weg. Mag hij in de cloud ook weg, met alles erin?
func (r *ronde) magWegInCloud(id int64, n *int) int {
	uit := weg
	for _, c := range r.p.boom.In(id) {
		if r.zonder[c.ID] {
			return houden // die stond hier niet, dus die heeft hier ook niemand weggegooid
		}
		if Negeer(c.Naam) {
			if c.Map {
				return houden
			}
			continue // een los tijdelijk bestand gaat mee naar de prullenbak
		}
		e := r.p.g.alles[c.ID]
		k := r.plek[c.ID]
		switch {
		case e == nil || e.Gemaakt != c.Gemaakt || e.Map != c.Map:
			return houden
		case r.onbekend[c.ID]:
			uit = wachten
		case k != nil && cloudWeg(e, c):
			return houden // hierheen verplaatst in de cloud
		case k != nil:
			if o, ok := r.ouderVan(k); ok && r.onderIn(o, c.ID) {
				return houden // de cloud heeft ze juist andersom in elkaar zitten, en die wint
			}
			uit = wachten // hier ergens anders heen verplaatst: dat gaat voor
		case c.Map:
			switch r.magWegInCloud(c.ID, n) {
			case houden:
				return houden
			case wachten:
				uit = wachten
			}
		case c.Sha != e.Sha:
			return houden
		case r.misschien[c.ID] || r.buiten(e):
			uit = wachten
		default:
			*n++
		}
	}
	return uit
}

// Een map is in de cloud weg. Mag hij hier ook weg?
func (r *ronde) magWegHier(m *Knoop, n *int) int {
	uit := weg
	if m.dicht {
		return wachten
	}
	for _, k := range m.kinderen {
		if k.soort == ander {
			continue
		}
		if k.e == nil {
			return houden
		}
		if _, ok := r.rij(k.e.ID); ok {
			if r.hierWeg(k.e, k) {
				return houden
			}
			uit = wachten
			continue
		}
		x := r.magWegKnoop(k, n)
		if x == houden {
			return houden
		}
		uit = max(uit, x)
	}
	return uit
}
func (r *ronde) magWegKnoop(k *Knoop, n *int) int {
	if r.loopt(k) {
		return wachten
	}
	if k.soort == mapje {
		return r.magWegHier(k, n)
	}
	sha, ok := r.sha(k)
	if !ok {
		return wachten
	}
	if sha != k.e.Sha || k.e.Komt != "" { // we stuurden net iets anders en weten niet of dat aankwam: dan liever houden
		return houden
	}
	*n++
	return weg
}

type kandidaat struct {
	id int64
	k  *Knoop
	n  int
}

func (r *ronde) gooiWeg() {
	p := r.p
	totaal := p.g.bestand
	var inCloud, hier []kandidaat
	var loop func(int64)
	loop = func(id int64) {
		for _, c := range r.in(id) {
			e := p.g.alles[c.ID]
			if e == nil || r.plek[c.ID] != nil || r.onbekend[c.ID] {
				if c.Map && !r.onbekend[c.ID] {
					loop(c.ID)
				}
				continue
			}
			if !p.schrijven {
				r.vergeetAlles(c.ID)
				r.n++
				continue
			}
			sinds, ok := p.vermist[c.ID]
			if !ok {
				p.vermist[c.ID] = p.nu()
				sinds = p.nu()
			}
			n, wat := 1, weg
			if c.Map {
				n = 0
				wat = r.magWegInCloud(c.ID, &n)
			} else if c.Sha != e.Sha {
				wat = houden
			} else if r.misschien[c.ID] || r.buiten(e) {
				wat = wachten
			}
			switch {
			case wat == houden:
				r.vergeet(c.ID)
				r.n++
				if c.Map {
					loop(c.ID)
				}
			case wat == wachten:
			case p.nu().Sub(sinds) < echtWeg:
				p.opnieuw(sinds.Add(echtWeg))
			case r.mag(sleutelID(c.ID)):
				inCloud = append(inCloud, kandidaat{id: c.ID, n: n})
			}
		}
	}
	loop(p.Map)
	var langs func(*Knoop)
	langs = func(m *Knoop) {
		for _, k := range m.opRij() {
			if k.e == nil || r.zie(k.e.ID) {
				if k.soort == mapje {
					langs(k)
				}
				continue
			}
			n := 0
			switch r.magWegKnoop(k, &n) {
			case houden:
				r.vergeet(k.e.ID)
				r.n++
				if k.soort == mapje {
					langs(k)
				}
			case weg:
				if r.mag(sleutelID(k.e.ID)) {
					hier = append(hier, kandidaat{id: k.e.ID, k: k, n: n})
				}
			}
		}
	}
	langs(r.wortel)
	r.vragen = nil
	inCloud = r.rem(InCloud, inCloud, totaal)
	for _, k := range inCloud {
		r.merkGaat(k.id)
	}
	if len(inCloud) > 0 && p.g.Bewaar() != nil {
		return
	}
	for _, k := range inCloud {
		if r.stop != nil {
			return
		}
		r.wegInCloud(k)
	}
	for _, k := range r.rem(Hier, hier, totaal) {
		if r.stop != nil {
			return
		}
		r.wegHier(k)
	}
}

// rem houdt tegen wat te veel tegelijk is. Een virus, een verkeerde klik of een lege schijf mag niet alles meenemen.
func (r *ronde) rem(richting int, l []kandidaat, totaal int) []kandidaat {
	p := r.p
	p.mu.Lock()
	keus, terug := p.keus[richting], p.terug[richting]
	p.keus[richting], p.terug[richting] = nil, false
	p.mu.Unlock()
	if len(l) == 0 {
		return nil
	}
	var ja, rest []kandidaat
	n := 0
	for _, k := range l {
		switch {
		case keus[k.id] && terug:
			r.vergeetAllesHier(k)
			r.n++
		case keus[k.id]:
			ja = append(ja, k)
		default:
			rest = append(rest, k)
			n += k.n
		}
	}
	if len(ja) > 0 {
		p.recent[richting] = nil
	}
	p.recent[richting] = slices.DeleteFunc(p.recent[richting], func(t tel) bool { return p.nu().Sub(t.wanneer) > time.Hour })
	al := 0
	for _, t := range p.recent[richting] {
		al += t.n
	}
	grens := p.regels().Vraag
	if grens > 0 && n > 0 && (n+al > grens || n+al >= 10 && 4*(n+al) > totaal+al) {
		v := Vraag{Richting: richting, Aantal: n, ids: map[int64]bool{}}
		for _, k := range rest {
			v.ids[k.id] = true
			if len(v.Voorbeelden) < 5 {
				naam := ""
				if k.k != nil {
					naam = p.toon(k.k)
				} else {
					naam = r.toonCloud(k.id)
				}
				v.Voorbeelden = append(v.Voorbeelden, naam)
			}
		}
		r.vragen = append(r.vragen, v)
		return ja
	}
	if n > 0 {
		p.recent[richting] = append(p.recent[richting], tel{p.nu(), n})
	}
	return append(ja, rest...)
}
func (r *ronde) toonCloud(id int64) string {
	naam := ""
	for i := 0; i < 250 && id != r.p.Map; i++ {
		c, ok := r.p.boom.Geef(id)
		if !ok {
			break
		}
		naam = filepath.Join(c.Naam, naam)
		id = c.Ouder
	}
	return naam
}

// Alles in deze map op de computer kennen we even niet meer: dan is het weer nieuw.
func (r *ronde) vergeetAllesHier(k kandidaat) {
	if k.k == nil {
		r.vergeetAlles(k.id)
		return
	}
	var loop func(*Knoop)
	loop = func(n *Knoop) {
		for _, x := range n.kinderen {
			loop(x)
		}
		if n.e != nil {
			r.vergeet(n.e.ID)
		}
	}
	loop(k.k)
}
func (r *ronde) merkGaat(id int64) {
	if e := r.p.g.alles[id]; e != nil && !e.Gaat {
		x := *e
		x.Gaat = true
		r.p.g.Zet(x)
	}
	for _, k := range opNummer(r.p.g.in[id]) {
		if r.plek[k.ID] == nil {
			r.merkGaat(k.ID)
		}
	}
}
func (r *ronde) wegInCloud(k kandidaat) {
	p := r.p
	c, ok := p.boom.Geef(k.id)
	if !ok {
		return
	}
	was := c.Sha
	if c.Map {
		was = p.boom.Kenmerk(k.id)
	}
	naam := r.toonCloud(k.id)
	if err := p.wolk.Weg(r.ctx, k.id, was); err != nil {
		r.foutCloud(sleutelID(k.id), naam, err)
		return
	}
	p.boom.WegMetAlles(k.id)
	r.vergeetAlles(k.id)
	p.gebeurd("weg-cloud", naam)
	r.n++
}
func (r *ronde) wegHier(k kandidaat) {
	p := r.p
	naam := p.toon(k.k)
	if err := p.nogZoHelemaal(k.k); err != nil {
		r.foutSchijf(sleutelID(k.id), naam, err)
		return
	}
	doel, err := p.naarWeg(p.padVan(k.k), naam)
	if err != nil {
		r.foutSchijf(sleutelID(k.id), naam, err)
		return
	}
	p.ruimLeeg(k.k, doel)
	r.verhang(k.k, p.park, k.k.naam)
	r.vergeetAllesHier(k)
	p.gebeurd("weg-hier", naam)
	r.n++
}

// naarWeg zet iets apart, op de dag van vandaag. Na een maand (of wat iemand koos) gaat het echt weg.
func (p *Paar) naarWeg(pad, naam string) (string, error) {
	dag := p.eigen("weg", p.nu().Format("2006-01-02"))
	for i := 1; ; i++ {
		doel := filepath.Join(dag, naam)
		if i > 1 {
			doel = filepath.Join(filepath.Dir(doel), genummerd(filepath.Base(doel), i))
		}
		if err := os.MkdirAll(filepath.Dir(doel), 0o755); err != nil && i < 50 {
			dag += "_" // er staat een bestand waar nu een map moet
			continue
		}
		err := verplaats(pad, doel)
		if errors.Is(err, fs.ErrExist) && i < 10000 {
			continue
		}
		return doel, err
	}
}

// ruimOp gooit een keer per dag weg wat lang genoeg bewaard is.
func (p *Paar) ruimOp() {
	if p.nu().Sub(p.opgeruimd) < 12*time.Hour {
		return
	}
	p.opgeruimd = p.nu()
	dagen, _ := os.ReadDir(p.eigen("weg"))
	voor := p.nu().AddDate(0, 0, -p.regels().Bewaar)
	for _, d := range dagen {
		if t, err := time.ParseInLocation("2006-01-02", strings.TrimRight(d.Name(), "_"), time.Local); err == nil && t.Before(voor) {
			os.RemoveAll(p.eigen("weg", d.Name()))
		}
	}
	delen, _ := os.ReadDir(p.eigen("deel"))
	for _, d := range delen {
		if i, err := d.Info(); err == nil && p.nu().Sub(i.ModTime()) > 7*24*time.Hour && !strings.HasPrefix(d.Name(), "oud-") {
			os.Remove(p.eigen("deel", d.Name()))
		}
	}
}

// nietHier haalt mappen van deze computer die er niet meer hoeven te staan. In de cloud blijft alles. Is er hier nog iets dat niet in de
// cloud staat, dan gaat dat eerst voor.
func (r *ronde) nietHier(zonder []int64) {
	p := r.p
	for _, id := range zonder {
		n := r.plek[id]
		if p.g.alles[id] == nil {
			r.zonder[id] = true
			continue
		}
		if n == nil && !r.onbekend[id] {
			r.vergeetAlles(id)
			r.zonder[id] = true
			continue
		}
		if n == nil || !r.schoon(n) {
			continue
		}
		naam := p.toon(n)
		if err := p.nogZoHelemaal(n); err != nil {
			r.foutSchijf(sleutelID(id), naam, err)
			continue
		}
		doel, err := p.naarWeg(p.padVan(n), naam)
		if err != nil {
			r.foutSchijf(sleutelID(id), naam, err)
			continue
		}
		// Dit staat allemaal precies zo in de cloud, dus hier hoeven we het niet nog een maand te bewaren.
		var ruim func(*Knoop, string)
		ruim = func(n *Knoop, pad string) {
			for _, k := range n.kinderen {
				ruim(k, filepath.Join(pad, k.naam))
			}
			if n.soort == bestand {
				if d, err := kijk(pad); err != nil || d.grootte != n.grootte || d.mtime != n.mtime {
					return
				}
			}
			if n.soort != ander {
				os.Remove(pad)
			}
		}
		ruim(n, doel)
		r.verhang(n, p.park, n.naam)
		r.vergeetAllesHier(kandidaat{id: id, k: n})
		r.zonder[id] = true
		r.n++
	}
}

// schoon: alles hierin staat precies zo in de cloud.
func (r *ronde) schoon(n *Knoop) bool {
	if n.e == nil || n.dicht || n.soort == ander || r.loopt(n) || r.hierWeg(n.e, n) {
		return false
	}
	c, ok := r.p.boom.Geef(n.e.ID)
	if !ok || cloudWeg(n.e, c) {
		return false
	}
	if n.soort == bestand {
		sha, ok := r.sha(n)
		return ok && sha == n.e.Sha
	}
	for _, k := range n.kinderen {
		if !r.schoon(k) {
			return false
		}
	}
	return true
}

// ───────── Inhoud ─────────

func (r *ronde) inhoud() {
	r.alles(func(n *Knoop) {
		if r.stop != nil || n.soort != bestand && !n.dicht {
			return
		}
		if n.dicht {
			r.fout(sleutelPad(r.p.toon(n)), r.p.toon(n), "nietlezen", "", 5*time.Minute)
			return
		}
		if r.loopt(n) {
			return
		}
		if n.e == nil {
			r.nieuwHier(n)
		} else if c, ok := r.rij(n.e.ID); ok {
			r.zelfde(n, c)
		}
	})
	var loop func(int64)
	loop = func(id int64) {
		m := r.mapKnoop(id)
		for _, c := range r.in(id) {
			if r.stop != nil {
				return
			}
			if c.Map {
				loop(c.ID)
			} else if r.p.g.alles[c.ID] == nil && m != nil && !m.dicht && m.ouder != r.p.park {
				r.nieuwInCloud(m, c)
			}
		}
	}
	loop(r.p.Map)
	r.remAnders(InCloud)
	r.remAnders(Hier)
}

// verschil is een bestand met een andere inhoud, terwijl het aan de andere kant nog is zoals het was.
type verschil struct {
	n   *Knoop
	c   cloud.Rij
	sha string // van het bestand op deze computer
}

// remAnders houdt tegen wat ineens te veel tegelijk een andere inhoud krijgt. Gijzelsoftware op deze computer komt zo niet in de cloud, en wat iemand
// in de cloud vernielt niet op deze computer. Elk bestand telt één keer per uur, hoe vaak je het ook bewaart.
func (r *ronde) remAnders(kant int) {
	p, l, nu := r.p, r.verschil[kant], r.p.nu()
	p.mu.Lock()
	keus, terug := p.keus[kant+2], p.terug[kant+2]
	p.keus[kant+2], p.terug[kant+2] = nil, false
	p.mu.Unlock()
	if len(keus) > 0 && !terug {
		p.vrij[kant] = nu.Add(time.Hour) // wat er van hetzelfde nog achteraan komt, hoeft niet weer te vragen
	}
	if p.over[kant] == nil {
		p.over[kant] = map[int64]time.Time{}
	}
	over := p.over[kant]
	maps.DeleteFunc(over, func(_ int64, t time.Time) bool { return nu.Sub(t) > time.Hour })
	n := len(over)
	for i, v := range l {
		id := v.c.ID
		if keus[id] {
			x := *v.n.e
			x.Vraagt = ""
			if terug {
				x.Vraagt = "nee"
			}
			l[i].n.e = p.g.Zet(x)
		}
		if _, al := over[id]; !al && v.n.e.Vraagt != "nee" {
			n++
		}
	}
	grens := p.regels().Vraag
	vragen := grens > 0 && !p.vrij[kant].After(nu)
	vraag := Vraag{Richting: kant + 2, ids: map[int64]bool{}}
	for _, v := range l {
		if r.stop != nil {
			return
		}
		_, al := over[v.c.ID]
		switch {
		case v.n.e.Vraagt == "nee":
			r.andersTerug(kant, v)
		case vragen && !al && (n > grens || v.n.e.Vraagt == "?"):
			if v.n.e.Vraagt == "" {
				x := *v.n.e
				x.Vraagt = "?"
				v.n.e = p.g.Zet(x)
			}
			vraag.Aantal++
			vraag.ids[v.c.ID] = true
			if len(vraag.Voorbeelden) < 5 {
				vraag.Voorbeelden = append(vraag.Voorbeelden, p.toon(v.n))
			}
		default:
			if !al {
				over[v.c.ID] = nu
			}
			r.andersDoor(kant, v)
		}
	}
	if vraag.Aantal > 0 {
		r.vragen = append(r.vragen, vraag)
	}
}

// andersDoor: de andere inhoud gaat ook naar de andere kant.
func (r *ronde) andersDoor(kant int, v verschil) {
	p, n, c := r.p, v.n, v.c
	if kant == InCloud {
		r.stuurOver(n, c, v.sha)
	} else if p.s != nil && !r.hoortHier(n) && (n.los || tekort(p.Pad, c.Grootte)) {
		r.maakLeeg(n) // en in de volgende ronde wordt het een leeg bestand van de nieuwe versie
	} else if klaar := r.gehaald(c, p.toon(n)); klaar != "" {
		r.leg(n, c, klaar)
	}
}

// andersTerug: de kant die niet veranderde, wint. Van de andere inhoud blijft er één bewaard: hier bij wat weggehaald is, en in de cloud als eerdere versie.
func (r *ronde) andersTerug(kant int, v verschil) {
	p, n, c := r.p, v.n, v.c
	if kant == Hier && p.schrijven {
		r.stuurOver(n, c, v.sha)
		return
	}
	klaar := r.gehaald(c, p.toon(n))
	if klaar == "" {
		return
	}
	m := n.ouder
	if kant == Hier { // in deze map mag je alleen kijken: allebei bewaren
		if r.opzij(n) {
			r.plaats(m, c, klaar)
		}
		return
	}
	naam := p.toon(n)
	if err := p.nogZo(n); err != nil {
		r.foutSchijf(sleutelID(c.ID), naam, err)
		return
	}
	if _, err := p.naarWeg(p.padVan(n), naam); err != nil {
		r.foutSchijf(sleutelID(c.ID), naam, err)
		return
	}
	r.verhang(n, p.park, n.naam)
	r.vergeet(c.ID)
	r.plaats(m, c, klaar)
}
func (r *ronde) stuurOver(n *Knoop, c cloud.Rij, sha string) {
	p := r.p
	if n.e.Komt != sha {
		x := *n.e
		x.Komt = sha
		n.e = p.g.Zet(x)
	}
	r.taak(&taak{soort: zet, sleutel: sleutelID(c.ID), pad: p.padVan(n), toon_: p.toon(n), grootte: n.grootte, knoop: n, rij: c, sha: sha})
}

// Een bestand dat aan beide kanten staat.
func (r *ronde) zelfde(n *Knoop, c cloud.Rij) {
	p, e := r.p, n.e
	if n.leeg {
		r.zelfdeLeeg(n, c)
		return
	}
	if e.Hol != 0 { // iemand opende het, of het leegmaken lukte niet
		x := *e
		x.Hol = 0
		if x.Sinds <= 1 {
			x.Sinds = p.nu().Unix()
		}
		n.e = p.g.Zet(x)
		e = n.e
	}
	sha, ok := r.sha(n)
	if !ok {
		return
	}
	if sha == e.Sha && (n.mtime != e.Mtime || n.grootte != e.Grootte || n.inode != e.Inode) {
		x := *e
		x.Mtime, x.Grootte, x.Inode = n.mtime, n.grootte, n.inode
		n.e = p.g.Zet(x)
		e = n.e
	}
	if sha == c.Sha {
		if sha != e.Sha || e.Komt != "" || e.Vraagt != "" {
			x := *e
			x.Komt, x.Vraagt = "", ""
			x.Sha, x.Mtime, x.Grootte, x.Inode = sha, n.mtime, n.grootte, n.inode
			n.e = p.g.Zet(x)
		}
		if p.s != nil {
			r.vol(n, c)
		}
		return
	}
	if !r.mag(sleutelID(c.ID)) {
		return
	}
	if c.Sha == e.Sha && p.schrijven {
		r.verschil[InCloud] = append(r.verschil[InCloud], verschil{n, c, sha})
		return
	}
	if sha == e.Sha && (e.Komt == "" || e.Vraagt == "nee") {
		r.verschil[Hier] = append(r.verschil[Hier], verschil{n, c, sha})
		return
	}
	// Beide kanten veranderden (of dat weten we niet zeker): allebei bewaren.
	if klaar := r.gehaald(c, p.toon(n)); klaar != "" {
		m := n.ouder
		if r.opzij(n) {
			r.plaats(m, c, klaar)
		}
	}
}

// Een bestand dat we nog niet kennen.
func (r *ronde) nieuwHier(n *Knoop) {
	p := r.p
	pad := p.toon(n)
	ouder, ok := r.ouderVan(n)
	if !ok || ouder != p.Map && !r.zie(ouder) {
		if !p.schrijven {
			r.alleen++
		}
		return
	}
	if c, er := r.tegenhanger(ouder, n); er {
		t := p.g.alles[c.ID]
		switch {
		case r.zonder[c.ID], t == nil && c.Map:
			if r.mag(sleutelPad(pad)) {
				r.opzij(n)
				r.vers = true
			}
			return
		case t == nil: // nieuw aan beide kanten; nieuwInCloud vergelijkt ze
			if m, ok := r.leegMerk(n); ok && p.boom.Heeft(m.ID) {
				r.wees(n)
			}
			return
		case r.onbekend[t.ID]:
			return
		case r.plek[t.ID] == nil: // gaat zo weg in de cloud
			r.vers = r.vers || r.n > 0
			return
		case p.schrijven && r.hierWeg(t, r.plek[t.ID]) && !cloudWeg(t, c):
			return // maakt zo plaats
		}
		if r.mag(sleutelPad(pad)) && r.opzij(n) {
			r.vers = true
		}
		return
	}
	if n.leeg {
		r.wees(n)
		return
	}
	if !p.schrijven {
		r.alleen++
		return
	}
	if !r.stil(n) || !r.mag(sleutelPad(pad)) {
		return
	}
	r.taak(&taak{soort: stuur, sleutel: sleutelPad(pad), pad: p.padVan(n), toon_: pad, grootte: n.grootte, knoop: n, ouder: ouder, naam: cloudNaam(n.naam), lokaal: n.naam, sha: p.hashes[p.afdruk(n)]})
}
func (r *ronde) nieuwInCloud(m *Knoop, c cloud.Rij) {
	p := r.p
	if !r.mag(sleutelID(c.ID)) {
		return
	}
	licht := p.s != nil && c.Grootte > 0 && !r.hoortHier(m)
	naam, bez := r.vrijVoor(m, c, nil)
	if bez != nil {
		if bez.e != nil || r.loopt(bez) {
			return // maakt zo plaats
		}
		if bez.leeg {
			r.leegOpPlek(bez, c)
			return
		}
		if bez.soort == mapje {
			if r.opzij(bez) {
				r.vers = true
			}
			return
		}
		sha, ok := r.sha(bez)
		if !ok {
			return
		}
		if sha == c.Sha {
			r.zet(bez, p.g.Zet(basisVan(c, bez)))
			return
		}
	}
	if licht {
		if bez == nil || r.opzij(bez) {
			r.zetKlaar(m, c)
		}
		return
	}
	klaar := r.gehaald(c, filepath.Join(p.toon(m), naam))
	if klaar == "" {
		return
	}
	if bez != nil && !r.opzij(bez) {
		return
	}
	r.plaats(m, c, klaar)
}

// gehaald geeft het bestand als het binnen is, en zet het anders in de rij.
func (r *ronde) gehaald(c cloud.Rij, toon string) string {
	p := r.p
	pad := p.eigen("deel", deelNaam(c))
	if _, err := os.Lstat(pad + ".heel"); err == nil {
		return pad + ".heel"
	}
	if tekort(p.Pad, c.Grootte) {
		r.fout(sleutelID(c.ID), toon, "schijfvol", "", 2*time.Minute)
		return ""
	}
	r.taak(&taak{soort: haal, sleutel: sleutelID(c.ID), pad: pad, toon_: toon, grootte: c.Grootte, rij: c})
	return ""
}

// Zoveel ruimte laten we altijd vrij: een volle schijf is erger dan een map die nog niet compleet is.
const reserve = 500 << 20

func tekort(pad string, grootte int64) bool {
	ruimte, ok := vrij(pad)
	return ok && uint64(grootte)+reserve > ruimte
}

func deelNaam(c cloud.Rij) string { return strconv.FormatInt(c.ID, 10) + "-" + c.Sha[:32] }

// plaats zet een nieuw bestand neer.
func (r *ronde) plaats(m *Knoop, c cloud.Rij, van string) {
	p := r.p
	naam, bez := r.vrijVoor(m, c, nil)
	if bez != nil {
		r.vers = true
		return
	}
	n := &Knoop{ouder: m, naam: naam, soort: bestand}
	if err := verplaats(van, p.padVan(n)); err != nil {
		r.foutSchijf(sleutelID(c.ID), p.toon(n), err)
		return
	}
	r.neergezet(n, c)
}

// leg zet nieuwe inhoud over een bestand dat hier niet veranderd is. Schreef een programma er net op dit moment in, dan blijft ook dat bewaard.
func (r *ronde) leg(n *Knoop, c cloud.Rij, van string) {
	p := r.p
	pad := p.padVan(n)
	if err := p.nogZo(n); err != nil {
		r.foutSchijf(sleutelID(c.ID), p.toon(n), err)
		return
	}
	if i, err := os.Lstat(pad); err == nil {
		os.Chmod(van, i.Mode().Perm())
	}
	oud := p.eigen("deel", "oud-"+strconv.FormatInt(c.ID, 10))
	os.Remove(oud)
	vast := os.Link(pad, oud) == nil
	if err := vervang(van, pad); err != nil {
		os.Remove(oud)
		r.foutSchijf(sleutelID(c.ID), p.toon(n), err)
		return
	}
	if vast {
		if d, err := kijk(oud); err == nil && (d.grootte != n.grootte || d.mtime != n.mtime) {
			k := *n
			if verplaats(oud, filepath.Join(p.padVan(n.ouder), p.andereNaam(&k))) == nil {
				p.gebeurd("versies", p.toon(n))
				r.vers = true
			}
		} else {
			os.Remove(oud)
		}
	}
	r.neergezet(n, c)
}
func (r *ronde) neergezet(n *Knoop, c cloud.Rij) {
	p := r.p
	d, err := p.kijk(p.padVan(n))
	if err != nil {
		r.vers = true
		return
	}
	n.grootte, n.mtime, n.inode, n.cloudstand, n.merk = d.grootte, d.mtime, d.inode, d.cloudstand, nil
	n.ouder.kinderen[p.sleutel(n.naam)] = n
	x := basisVan(c, n)
	if e := n.e; e != nil { // is het hier ook nog verplaatst, dan moet dat nog naar de cloud
		x.Ouder, x.Naam, x.Lokaal, x.Nog = e.Ouder, e.Naam, e.Lokaal, e.Nog
	}
	r.zet(n, p.g.Zet(x))
	p.gebeurd("gehaald", p.toon(n))
	r.n++
}

// stil: hier is even niet in geschreven.
func (r *ronde) stil(n *Knoop) bool {
	if over := time.Unix(0, n.mtime).Add(rustig).Sub(r.p.nu()); over > 0 && over <= 2*rustig {
		r.p.opnieuw(r.p.nu().Add(over))
		return false
	}
	return true
}
func (p *Paar) afdruk(n *Knoop) afdruk {
	a := afdruk{inode: n.inode, grootte: n.grootte, mtime: n.mtime}
	if !p.inodes {
		a.inode, a.pad = 0, p.padVan(n)
	}
	return a
}

// sha van een bestand op deze computer. Weten we die nog niet, dan komt het uitrekenen in de rij en is ok onwaar.
func (r *ronde) sha(n *Knoop) (string, bool) {
	p := r.p
	if e := n.e; e != nil && n.grootte == e.Grootte && n.mtime == e.Mtime && (n.inode == e.Inode || !p.inodes) {
		return e.Sha, true
	}
	if n.leeg { // de inhoud lezen we nooit zelf; in het merk staat welke het is
		m, ok := r.merk(n)
		return m.Sha, ok
	}
	if !r.stil(n) {
		return "", false
	}
	if s, ok := p.hashes[p.afdruk(n)]; ok {
		return s, true
	}
	k := "reken " + p.padVan(n)
	if !r.loopt(n) && r.mag(k) && !slices.ContainsFunc(r.taken, func(t *taak) bool { return t.sleutel == k }) {
		r.taak(&taak{soort: rekent, sleutel: k, pad: p.padVan(n), toon_: p.toon(n), grootte: n.grootte, knoop: n})
	}
	return "", false
}

// ───────── Als iets niet lukt ─────────

func sleutelID(id int64) string    { return "#" + strconv.FormatInt(id, 10) }
func sleutelPad(pad string) string { return "/" + pad }

// mag: is dit net misgegaan, dan wachten we even.
func (r *ronde) mag(sleutel string) bool {
	m := r.p.mis[sleutel]
	return !r.p.tegen.After(r.p.nu()) && (m == nil || !m.Tot.After(r.p.nu()))
}
func (r *ronde) fout(sleutel, pad, code, bericht string, wacht time.Duration) {
	r.p.misser(sleutel, pad, code, bericht, wacht)
}
func (p *Paar) misser(sleutel, pad, code, bericht string, wacht time.Duration) {
	m := p.mis[sleutel]
	if m == nil {
		m = &Misser{}
		p.mis[sleutel] = m
	}
	m.Code, m.Pad, m.Bericht, m.net = code, pad, bericht, true
	m.Tot = p.nu().Add(min(wacht<<min(m.keer, 6), max(wacht, 30*time.Minute)))
	m.keer++
}

// foutCloud: de cloud zei nee. Geen verbinding of een storing stopt de ronde; de rest gaat over dit ene bestand.
func (r *ronde) foutCloud(sleutel, pad string, err error) {
	stop, vers := r.p.foutCloud(sleutel, pad, err)
	if stop {
		r.stop = err
	}
	r.vers = r.vers || vers
}
func (p *Paar) foutCloud(sleutel, pad string, err error) (stop, vers bool) {
	c := cloud.Code(err)
	switch {
	case cloud.Tegengehouden(err): // dit gaat niet over dit ene bestand: even alles laten rusten
		p.tegen, p.houdt = p.nu().Add(time.Minute), true
		p.opnieuw(p.tegen)
	case c == 401 || cloud.Tijdelijk(err):
		return true, false
	case c == 404 || c == 409 || c == 422:
		if m := p.mis[sleutel]; m != nil && m.keer > 5 {
			p.misser(sleutel, pad, "cloud", err.Error(), time.Minute)
			return false, false
		}
		p.misser(sleutel, pad, "anders", err.Error(), 0)
		return false, true // onze lijst is oud
	case c == 507:
		p.misser(sleutel, pad, "cloudvol", err.Error(), 5*time.Minute)
	case c == 413:
		p.misser(sleutel, pad, "tegroot", err.Error(), time.Hour)
	default:
		p.misser(sleutel, pad, "cloud", err.Error(), 5*time.Minute)
	}
	return false, false
}
func (r *ronde) foutSchijf(sleutel, pad string, err error) {
	if r.p.foutSchijf(sleutel, pad, err) {
		r.vers = true
	}
}
func (p *Paar) foutSchijf(sleutel, pad string, err error) (vers bool) {
	switch {
	case errors.Is(err, errVeranderd) || errors.Is(err, fs.ErrNotExist) || errors.Is(err, fs.ErrExist):
		p.misser(sleutel, pad, "anders", "", 0)
		return true
	case schijfVol(err):
		p.misser(sleutel, pad, "schijfvol", "", 2*time.Minute)
	case bezet(err):
		p.misser(sleutel, pad, "open", "", 5*time.Second)
	case errors.Is(err, fs.ErrPermission):
		p.misser(sleutel, pad, "geentoegang", "", time.Minute)
	case errors.Is(err, syscall.ENAMETOOLONG) || errors.Is(err, syscall.EINVAL) || errors.Is(err, syscall.EILSEQ):
		p.misser(sleutel, pad, "naam", "", 10*time.Minute)
	default:
		p.misser(sleutel, pad, "schijf", err.Error(), time.Minute)
	}
	return false
}
