package gelijk

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"hash"
	"io"
	"io/fs"
	"os"
	"slices"
	"sync/atomic"
	"time"

	"eigencloud/computer/cloud"
)

type taakSoort uint8

const (
	rekent taakSoort = iota // de vingerafdruk van een bestand uitrekenen
	stuur                   // een nieuw bestand naar de cloud
	zet                     // een nieuwe versie naar de cloud
	haal                    // naar deze computer
	vult                    // een leeg bestand krijgt zijn inhoud
	leegt                   // de inhoud gaat van deze computer af
)

type taak struct {
	soort   taakSoort
	sleutel string
	pad     string
	toon_   string
	grootte int64
	knoop   *Knoop // hoe het bestand was toen de ronde het zag; alleen lezen
	rij     cloud.Rij
	ouder   int64
	naam    string
	lokaal  string
	sha     string
	start   time.Time
	merk    Merk
	wees    bool // een leeg bestand dat we niet kennen
	buiten  bool // en dat niet meer in onze map staat
	gedaan  atomic.Int64
	af      bool
}

// Onderweg is een bestand dat nu gehaald of gestuurd wordt.
type Onderweg struct {
	Pad     string `json:"pad"`
	Heen    bool   `json:"heen"` // naar de cloud
	Grootte int64  `json:"grootte"`
	Gedaan  int64  `json:"gedaan"`
	start   time.Time
}

func (t *taak) toon() Onderweg {
	return Onderweg{t.toon_, t.soort != haal && t.soort != vult, t.grootte, min(t.gedaan.Load(), t.grootte), t.start}
}

type uitslag struct {
	t      *taak
	rij    cloud.Rij
	sha    string
	err    error
	schijf bool // de fout kwam van deze computer
}

func (r *ronde) taak(t *taak) { r.taken = append(r.taken, t) }

// loopt: dit bestand is nu op weg naar de cloud, of wordt gevuld of leeggemaakt. Daar blijven we af tot het antwoord er is.
func (r *ronde) loopt(n *Knoop) bool {
	p := r.p
	if len(p.loopt) == 0 || n.soort != bestand {
		return false
	}
	for _, t := range p.loopt {
		if t.soort != rekent && t.soort != haal && (p.inodes && t.knoop.inode == n.inode || t.pad == p.padVan(n)) {
			return true
		}
	}
	return false
}

// Neem geeft het volgende werk. `klein`: alleen kleine bestanden, zodat een grote film een briefje niet ophoudt.
func (p *Paar) neem(klein bool) *taak {
	p.mu.Lock()
	defer p.mu.Unlock()
	for i, t := range p.taken {
		if klein && t.grootte > 8<<20 {
			return nil // op grootte gesorteerd: de rest is ook groot
		}
		if p.loopt[t.sleutel] != nil {
			continue
		}
		p.taken = slices.Delete(p.taken, i, i+1)
		t.start = time.Now()
		p.loopt[t.sleutel] = t
		return t
	}
	return nil
}
func (p *Paar) lever(u uitslag) {
	p.mu.Lock()
	u.t.af = true
	p.klaar = append(p.klaar, u)
	if cloud.Tegengehouden(u.err) {
		p.taken = nil // de rest hoeft het nu niet te proberen
	}
	p.mu.Unlock()
}

// verwerk zet neer wat er sinds de vorige ronde klaar is. Tot de ronde voorbij is begint er niets nieuws.
func (p *Paar) verwerk() error {
	p.mu.Lock()
	l := p.klaar
	p.klaar, p.taken = nil, nil
	p.mu.Unlock()
	var stop error
	for _, u := range l {
		t := u.t
		if u.err != nil {
			if errors.Is(u.err, context.Canceled) {
				stop = u.err
			} else if t.soort == vult || t.soort == leegt {
				p.nietGelukt(t, u)
			} else if u.schijf {
				p.foutSchijf(t.sleutel, t.toon_, u.err)
			} else if s, _ := p.foutCloud(t.sleutel, t.toon_, u.err); s {
				stop = u.err
			}
		} else {
			delete(p.mis, t.sleutel)
			if t.soort == leegt {
				delete(p.nietLeeg, t.merk.ID)
			}
		}
		if u.sha != "" && t.knoop != nil {
			if len(p.hashes) > 200_000 {
				clear(p.hashes)
			}
			p.hashes[p.afdruk2(t)] = u.sha
		}
		if u.err == nil && t.knoop != nil && t.soort != rekent && t.soort != vult && t.soort != leegt && !p.tegen.After(p.nu()) {
			p.houdt = false // de cloud neemt weer aan wat hier verandert; wat net tegelijk nog lukte, zegt dat niet
		}
		if u.err == nil {
			switch t.soort {
			case stuur:
				if p.g.alles[u.rij.ID] == nil && !u.rij.Map {
					p.boom.Zet(u.rij)
					p.g.Zet(Basis{ID: u.rij.ID, Ouder: u.rij.Ouder, Naam: u.rij.Naam, Lokaal: t.lokaal, Sha: u.sha, Grootte: t.knoop.grootte, Mtime: t.knoop.mtime, Inode: t.knoop.inode, Gemaakt: u.rij.Gemaakt})
					p.gebeurd("gestuurd", t.toon_)
				}
			case zet:
				if e := p.g.alles[u.rij.ID]; e != nil {
					x := *e
					x.Komt, x.Vraagt = "", ""
					x.Sha, x.Grootte, x.Mtime, x.Inode, x.Hol, x.Sinds = u.sha, t.knoop.grootte, t.knoop.mtime, t.knoop.inode, 0, 0
					p.g.Zet(x)
					p.boom.Zet(u.rij)
					p.gebeurd("gestuurd", t.toon_)
				}
			}
		}
		p.mu.Lock()
		delete(p.loopt, t.sleutel)
		p.mu.Unlock()
	}
	return stop
}
func (p *Paar) afdruk2(t *taak) afdruk {
	a := afdruk{inode: t.knoop.inode, grootte: t.knoop.grootte, mtime: t.knoop.mtime}
	if !p.inodes {
		a.inode, a.pad = 0, t.pad
	}
	return a
}

// sorteer: eerst uitrekenen (anders weten we niet wat er moet gebeuren), dan van klein naar groot.
func sorteer(l []*taak) {
	slices.SortStableFunc(l, func(a, b *taak) int {
		if a.grootte != b.grootte {
			return int(max(-1, min(1, a.grootte-b.grootte)))
		}
		return int(a.soort) - int(b.soort)
	})
}

// voerUit doet het werk zelf. Dit raakt alleen het bestand en de verborgen map aan, nooit het geheugen.
func (p *Paar) voerUit(ctx context.Context, t *taak) uitslag {
	if t.soort == haal {
		err, schijf := p.haal(ctx, t)
		return uitslag{t: t, err: err, schijf: schijf}
	}
	u := uitslag{t: t}
	switch t.soort {
	case vult:
		u.err = p.vul(ctx, t)
		return u
	case leegt:
		u.err = p.s.leeg(ctx, t.pad, t.knoop, t.merk)
		return u
	}
	f, err := openLees(t.pad)
	if err != nil {
		u.err, u.schijf = err, true
		return u
	}
	defer f.Close()
	b := &bron{f: f, k: t.knoop, ctx: ctx, t: t}
	if u.err = b.zelfde(); u.err != nil {
		u.schijf = true
		return u
	}
	sha := t.sha
	if sha == "" {
		h := sha256.New()
		if _, err := io.Copy(h, io.NewSectionReader(b, 0, t.grootte+1)); err != nil {
			u.err, u.schijf = err, true
			return u
		}
		if u.err = b.zelfde(); u.err != nil {
			u.schijf = true
			return u
		}
		sha = hex.EncodeToString(h.Sum(nil))
		t.gedaan.Store(0)
	}
	u.sha = sha
	in := cloud.Bron{Sha: sha, Grootte: t.grootte, Datum: t.knoop.mtime / 1e6, Lees: b}
	switch t.soort {
	case stuur:
		u.rij, u.err = p.wolk.Nieuw(ctx, t.ouder, t.naam, in)
	case zet:
		u.rij, u.err = p.wolk.Zet(ctx, t.rij.ID, t.rij.Ouder, t.rij.Sha, in)
	}
	if u.err != nil {
		if e := b.fout; e != nil {
			u.err, u.schijf = e, true
		} else if b.zelfde() != nil {
			u.err, u.schijf, u.sha = errVeranderd, true, ""
		}
	}
	return u
}

// bron leest een bestand en merkt het als iemand er intussen in schrijft.
type bron struct {
	f    *os.File
	k    *Knoop
	ctx  context.Context
	t    *taak
	keer int
	fout error
}

func (b *bron) zelfde() error {
	i, err := b.f.Stat()
	if err != nil {
		return err
	}
	if i.Size() != b.k.grootte || i.ModTime().UnixNano() != b.k.mtime {
		return errVeranderd
	}
	return nil
}
func (b *bron) ReadAt(p []byte, vanaf int64) (int, error) {
	if err := b.ctx.Err(); err != nil {
		return 0, err
	}
	if b.keer++; b.keer%256 == 0 {
		if err := b.zelfde(); err != nil {
			b.fout = err
			return 0, err
		}
	}
	n, err := b.f.ReadAt(p, vanaf)
	b.t.gedaan.Store(vanaf + int64(n))
	if err != nil && err != io.EOF {
		b.fout = err
	}
	return n, err
}

func (p *Paar) haal(ctx context.Context, t *taak) (err error, schijf bool) {
	f, err := os.OpenFile(t.pad, os.O_CREATE|os.O_RDWR, 0o666)
	if err != nil {
		return err, true
	}
	defer f.Close()
	h := sha256.New()
	al, err := io.Copy(h, f)
	if err != nil {
		return err, true
	}
	if al > t.grootte {
		if err := f.Truncate(0); err != nil {
			return err, true
		}
		f.Seek(0, io.SeekStart)
		h.Reset()
		al = 0
	}
	w := &naarSchijf{f: f, h: h, t: t, ctx: ctx, n: al}
	if al < t.grootte || t.grootte == 0 {
		if err := p.wolk.Haal(ctx, t.rij.ID, t.rij.Sha, al, w); err != nil {
			if w.fout != nil {
				return w.fout, true
			}
			return err, false
		}
	}
	if w.n != t.grootte || hex.EncodeToString(h.Sum(nil)) != t.rij.Sha {
		if w.n >= t.grootte {
			f.Truncate(0)
		}
		return errHalf, false
	}
	if err := f.Sync(); err != nil {
		return err, true
	}
	if err := f.Close(); err != nil {
		return err, true
	}
	d := time.UnixMilli(t.rij.Gewijzigd)
	if err := os.Chtimes(t.pad, d, d); err != nil {
		return err, true
	}
	return vervang(t.pad, t.pad+".heel"), true
}

var errHalf = errors.New("het bestand kwam niet heel aan")

type naarSchijf struct {
	f    *os.File
	h    hash.Hash
	t    *taak
	ctx  context.Context
	n    int64
	fout error
}

func (w *naarSchijf) Write(b []byte) (int, error) {
	if err := w.ctx.Err(); err != nil {
		return 0, err
	}
	n, err := w.f.Write(b)
	w.h.Write(b[:n])
	w.n += int64(n)
	w.t.gedaan.Store(w.n)
	if err != nil {
		w.fout = err
	}
	return n, err
}

// Omgeving is wat paren samen delen.
type Omgeving struct {
	Plek  chan struct{}        // zoveel bestanden tegelijk
	Fout  func(error)          // de cloud antwoordt niet of weigert; nil = het gaat weer goed
	Wacht func() time.Duration // hoelang een paar na een storing wacht
	Kijk  func() time.Duration // zo vaak kijken we ook zonder dat iemand iets meldt
}

// Wek: er is misschien iets veranderd, hier of in de cloud.
func (p *Paar) Wek() {
	select {
	case p.wek <- struct{}{}:
	default:
	}
}

// Draai houdt gelijk tot ctx stopt.
func (p *Paar) Draai(ctx context.Context, o Omgeving) {
	klaar := make(chan struct{}, 1)
	var bezig atomic.Int32
	werk := func(klein bool) {
		defer func() {
			bezig.Add(-1)
			select {
			case klaar <- struct{}{}:
			default:
			}
		}()
		for ctx.Err() == nil {
			t := p.neem(klein)
			if t == nil {
				return
			}
			if !klein {
				select {
				case o.Plek <- struct{}{}:
				case <-ctx.Done():
				}
			}
			p.lever(p.voerUit(ctx, t))
			if !klein && ctx.Err() == nil {
				<-o.Plek
			}
		}
	}
	for ctx.Err() == nil {
		begin := time.Now()
		straks, err := p.Ronde(ctx)
		if ctx.Err() != nil {
			break
		}
		duurde := time.Since(begin)
		wacht := max(o.Kijk(), 20*duurde)
		if straks > 0 {
			wacht = min(wacht, straks)
		}
		eigen := errors.Is(err, ErrMapWeg) || errors.Is(err, ErrAndereMap) || errors.Is(err, ErrCloudWeg) || isSchijf(err)
		if err != nil {
			wacht = 30 * time.Second
			if !eigen {
				o.Fout(err)
				wacht = o.Wacht()
			}
		} else {
			o.Fout(nil)
			for n := bezig.Load(); n < 5; n++ {
				bezig.Add(1)
				go werk(n == 0)
			}
		}
		klok := time.NewTimer(wacht)
		tussen := time.NewTimer(max(5*time.Second, 10*duurde))
	wachten:
		for {
			select {
			case <-ctx.Done():
				break wachten
			case <-klok.C:
				break wachten
			case <-p.wek:
				if err != nil && !eigen {
					continue // eerst moet de cloud weer antwoorden
				}
				select {
				case <-time.After(max(time.Second, duurde)):
				case <-ctx.Done():
				}
				break wachten
			case <-klaar:
				if bezig.Load() == 0 && p.isKlaar() {
					break wachten
				}
			case <-tussen.C:
				if p.isKlaar() {
					break wachten
				}
				tussen.Reset(2 * time.Second)
			}
		}
		klok.Stop()
		tussen.Stop()
	}
	for bezig.Load() > 0 {
		<-klaar
	}
	p.verwerk()
	p.Sluit()
}
func (p *Paar) isKlaar() bool { p.mu.Lock(); defer p.mu.Unlock(); return len(p.klaar) > 0 }
func isSchijf(err error) bool {
	var a *fs.PathError
	var b *os.LinkError
	return errors.As(err, &a) || errors.As(err, &b)
}
