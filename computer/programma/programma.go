// Package programma is wat er draait: het onthoudt de keuzes, houdt de mappen gelijk en laat in een venster zien hoe het gaat.
package programma

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"eigencloud/computer/cloud"
	"eigencloud/computer/gelijk"
	"eigencloud/computer/systeem"
)

// Instellingen staan in één bestand in de map van deze persoon.
type Instellingen struct {
	Cloud    string         `json:"cloud,omitempty"`
	Sleutel  string         `json:"sleutel,omitempty"` // op slot, zie systeem.Versleutel
	Computer string         `json:"computer,omitempty"`
	Wie      string         `json:"wie,omitempty"`
	Paren    []gelijk.Keuze `json:"paren,omitempty"`
	Opruimen []gelijk.Keuze `json:"opruimen,omitempty"` // doen niet meer mee, en moeten nog een gewone map worden
	Vraag    int            `json:"vraag"`              // vanaf zoveel bestanden tegelijk weggooien of veranderen eerst vragen; 0 = nooit
	Bewaar   int            `json:"bewaar"`             // dagen
	Taal     string         `json:"taal"`               // nl, en, of leeg: die van de computer
	Mee      bool           `json:"mee"`                // meestarten
	Bijwerk  bool           `json:"bijwerken"`          // vanzelf
	Pauze    int64          `json:"pauze,omitempty"`    // tot dan (unix); -1 = tot iemand verder gaat
}

// Verbinding met de cloud.
const (
	los       = "los"     // nog niet gekoppeld
	weer      = "opnieuw" // de cloud kent deze computer niet meer
	online    = "online"
	offline   = "offline"
	verbinden = "verbinden"
)

type loper struct {
	paar  *gelijk.Paar
	stop  context.CancelFunc
	klaar chan struct{}
	pad   string
	volgt bool // het systeem zegt het als er iets verandert
}

// Programma is alles bij elkaar.
type Programma struct {
	Versie    string
	Bijwerker Bijwerker // nil = werkt zichzelf niet bij

	map_    string
	ctx     context.Context
	mu      sync.Mutex
	inst    Instellingen
	klant   *cloud.Klant
	lopers  map[string]*loper
	eindigt map[string]chan struct{} // gestopt, maar nog niet helemaal klaar
	fouten  map[string]string        // paar dat niet eens open kan
	luiken  map[string]*gelijk.Luik  // van lichte mappen, zie ruimte.go
	bezet   map[string]bool          // even stil, omdat er iets aan verandert
	ruimt   sync.Mutex               // zie ruimOp; nooit pakken met p.mu al in handen
	staat   string
	fout    string
	sinds   time.Time
	misging int
	stand   string // van de bestanden in de cloud, volgens de laatste vraag
	plek    chan struct{}
	kopp    *koppeling
	poort   int
	toegang string
	por     chan struct{}
	Pad     string // van het programma zelf, voor meestarten
	StopNu  func()
	Gedaan  func() // er is iets veranderd dat het icoon wil weten
}

// Bijwerker haalt een nieuwe versie van dit programma op.
type Bijwerker interface {
	Kijk(ctx context.Context) (string, error) // de nieuwere versie die klaarstaat, of leeg
	Herstart() error
}

func Nieuw(ctx context.Context, versie string) (*Programma, error) {
	d, err := systeem.Gegevens()
	if err != nil {
		return nil, err
	}
	p := &Programma{Versie: versie, map_: d, ctx: ctx, lopers: map[string]*loper{}, eindigt: map[string]chan struct{}{}, fouten: map[string]string{}, luiken: map[string]*gelijk.Luik{}, bezet: map[string]bool{}, plek: make(chan struct{}, 4), por: make(chan struct{}, 1), Gedaan: func() {}, StopNu: func() {}}
	p.inst = Instellingen{Vraag: 50, Bewaar: 30, Mee: true, Bijwerk: true}
	b, err := os.ReadFile(filepath.Join(d, "instellingen.json"))
	if err == nil {
		err = json.Unmarshal(b, &p.inst)
	}
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return nil, err
	}
	for i, k := range p.inst.Paren {
		p.inst.Paren[i].Licht = k.Licht || gelijk.IsLicht(k)
	}
	p.staat = los
	return p, nil
}

func (p *Programma) bewaar() error {
	b, err := json.MarshalIndent(p.inst, "", "  ")
	if err != nil {
		return err
	}
	return systeem.Schrijf(filepath.Join(p.map_, "instellingen.json"), b, 0o600)
}

// Engels: welke taal het programma spreekt.
func (p *Programma) Engels() bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.engels()
}
func (p *Programma) engels() bool {
	if p.inst.Taal != "" {
		return p.inst.Taal != "nl"
	}
	return systeem.Engels()
}
func (p *Programma) taal() string {
	if p.engels() {
		return "en"
	}
	return "nl"
}

// Draai begint en komt terug als alles gestopt is.
func (p *Programma) Draai() {
	p.ruimOp()
	p.mu.Lock()
	if p.inst.Cloud != "" {
		if err := p.verbind(); err != nil {
			log.Print(err)
			p.staat = weer
		}
	}
	p.mu.Unlock()
	if p.Bijwerker != nil {
		go p.werkBij()
	}
	p.vraagRond()
	p.mu.Lock()
	l := p.stopAlles()
	p.mu.Unlock()
	wacht(l)
	p.sluitLuiken()
}

func (p *Programma) verbind() error {
	b, err := base64.StdEncoding.DecodeString(p.inst.Sleutel)
	if err == nil {
		b, err = systeem.Ontsleutel(b)
	}
	if err != nil {
		return err
	}
	p.klant = cloud.Nieuw(p.inst.Cloud, string(b), p.Versie, p.taal())
	p.staat, p.fout = verbinden, ""
	p.begin()
	return nil
}

// begin start wat er zou moeten lopen en nog niet loopt.
func (p *Programma) begin() {
	p.doeOpen()
	if p.klant == nil || p.staat == weer || p.pauze() {
		return
	}
	for _, k := range p.inst.Paren {
		if p.lopers[k.ID] != nil || p.bezet[k.ID] || k.Licht && p.luiken[k.ID] == nil {
			continue
		}
		if oud := p.eindigt[k.ID]; oud != nil {
			select {
			case <-oud:
				delete(p.eindigt, k.ID)
			default:
				continue // de volgende keer
			}
		}
		paar, err := gelijk.Open(k, filepath.Join(p.map_, "paren"), p.klant, p.regels, p.luiken[k.ID])
		p.lukteNiet(k.ID, err)
		if err != nil {
			continue
		}
		ctx, stop := context.WithCancel(p.ctx)
		l := &loper{paar: paar, stop: stop, klaar: make(chan struct{}), pad: k.Pad}
		p.lopers[k.ID] = l
		go func() {
			defer close(l.klaar)
			go p.volg(ctx, l)
			paar.Draai(ctx, gelijk.Omgeving{Plek: p.plek, Fout: p.gaat, Wacht: p.wacht, Kijk: func() time.Duration {
				p.mu.Lock()
				defer p.mu.Unlock()
				if l.volgt {
					return 10 * time.Minute
				}
				return 30 * time.Second
			}})
		}()
	}
}

// volg laat het systeem zeggen dat er iets veranderde. Kan dat niet (meer), dan probeert het later opnieuw; intussen kijken we vaker zelf.
func (p *Programma) volg(ctx context.Context, l *loper) {
	zet := func(v bool) { p.mu.Lock(); l.volgt = v; p.mu.Unlock() }
	for ctx.Err() == nil {
		zet(true)
		err := systeem.Volg(ctx, l.pad, gelijk.EigenMap, l.paar.Wek)
		zet(false)
		if err != nil && ctx.Err() == nil {
			log.Printf("volgen: %v", err)
		}
		l.paar.Wek()
		select {
		case <-ctx.Done():
		case <-time.After(time.Minute):
		}
	}
}

func (p *Programma) regels() gelijk.Regels {
	p.mu.Lock()
	defer p.mu.Unlock()
	return gelijk.Regels{Vraag: p.inst.Vraag, Bewaar: p.inst.Bewaar, Computer: p.inst.Computer, Engels: p.engels()}
}

func (p *Programma) pauze() bool {
	return p.inst.Pauze < 0 || p.inst.Pauze > time.Now().Unix()
}

// stopAlles zet alles stil; wacht met het slot open tot het echt klaar is.
func (p *Programma) stopAlles() []*loper {
	var l []*loper
	for id, x := range p.lopers {
		x.stop()
		l = append(l, x)
		p.eindigt[id] = x.klaar
		delete(p.lopers, id)
	}
	return l
}
func wacht(l []*loper) {
	for _, x := range l {
		<-x.klaar
	}
}

// gaat hoort van een paar of de cloud antwoordt.
func (p *Programma) gaat(err error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.hoe(err)
}
func (p *Programma) hoe(err error) {
	was := p.staat
	switch {
	case p.staat == los || p.staat == weer:
		return
	case err == nil:
		if p.staat != online {
			for _, l := range p.lopers {
				l.paar.Wek()
			}
		}
		p.staat, p.fout, p.misging = online, "", 0
	case cloud.Code(err) == 401:
		p.staat = weer
		l := p.stopAlles()
		go wacht(l)
	default:
		if p.staat != offline {
			p.sinds = time.Now()
		}
		p.staat, p.fout = offline, err.Error()
		p.misging++
	}
	if was != p.staat {
		p.Gedaan()
	}
}

// Na een storing eerst snel weer proberen en dan steeds rustiger.
func (p *Programma) wacht() time.Duration {
	p.mu.Lock()
	defer p.mu.Unlock()
	return min(5*time.Minute, 10*time.Second<<min(p.misging, 5))
}

// Zo vaak vragen we de cloud of er iets veranderd is.
const vraagElke = 10 * time.Second

func (p *Programma) vraagRond() {
	for {
		wachten := vraagElke
		p.mu.Lock()
		k, st := p.klant, p.kort()
		if p.staat == los || p.staat == weer {
			k = nil
		}
		p.begin() // een pauze die voorbij is, of een map die eerst niet kon
		opruimen := len(p.inst.Opruimen) > 0
		if p.staat == offline {
			wachten = min(5*time.Minute, vraagElke<<min(p.misging, 5))
		}
		p.mu.Unlock()
		p.herstelLuiken()
		if opruimen {
			p.ruimOp()
		}
		if k != nil {
			ctx, stop := context.WithTimeout(p.ctx, 40*time.Second)
			a, err := k.Stand(ctx, st)
			stop()
			if p.ctx.Err() != nil {
				return
			}
			p.mu.Lock()
			if p.klant == k {
				p.hoe(err)
				if err == nil {
					if a.Bestanden != p.stand {
						for _, l := range p.lopers {
							l.paar.Wek()
						}
					}
					if a.Naam != p.inst.Computer || a.Wie != p.inst.Wie {
						p.inst.Computer, p.inst.Wie = a.Naam, a.Wie
						p.bewaar()
					}
					p.stand = a.Bestanden
				}
			}
			p.mu.Unlock()
		}
		p.Gedaan()
		select {
		case <-p.ctx.Done():
			return
		case <-p.por:
		case <-time.After(wachten):
		}
	}
}
func (p *Programma) porren() {
	select {
	case p.por <- struct{}{}:
	default:
	}
}

// kort is wat de cloud over deze computer te horen krijgt: aantallen en de namen van de gekozen mappen, geen namen van bestanden.
func (p *Programma) kort() cloud.Stand {
	s := cloud.Stand{Fase: "gelijk"}
	for _, k := range p.inst.Paren {
		if len(s.Mappen) < 50 {
			n := []rune(filepath.Base(k.Pad))
			s.Mappen = append(s.Mappen, string(n[:min(len(n), 200)]))
		}
		l := p.lopers[k.ID]
		if l == nil {
			if p.fouten[k.ID] != "" {
				s.Fase = "probleem"
			}
			continue
		}
		t := l.paar.Toestand()
		s.Bestanden += t.Bestanden
		s.Bezig += t.Wachten
		s.Mislukt += len(t.Missers)
		switch {
		case t.Probleem != "":
			s.Fase = "probleem"
		case len(t.Vragen) > 0 && s.Fase != "probleem":
			s.Fase = "vraag"
		case !t.Gelijk && s.Fase == "gelijk":
			s.Fase = "bezig"
		}
	}
	if p.pauze() {
		s.Fase = "pauze"
	}
	return s
}

// Kort voor het icoon bij de klok.
func (p *Programma) Kort() (fase string, aantal int) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.staat != online && p.staat != verbinden && !p.pauze() {
		return p.staat, 0
	}
	if len(p.inst.Paren) == 0 {
		return "kiezen", 0
	}
	s := p.kort()
	return s.Fase, s.Bezig
}

func (p *Programma) werkBij() {
	klok := time.NewTimer(2 * time.Minute)
	for {
		select {
		case <-p.ctx.Done():
			return
		case <-klok.C:
		}
		klok.Reset(6 * time.Hour)
		p.mu.Lock()
		aan := p.inst.Bijwerk
		p.mu.Unlock()
		if !aan {
			continue
		}
		v, err := p.Bijwerker.Kijk(p.ctx)
		if err != nil {
			log.Printf("bijwerken: %v", err)
			klok.Reset(30 * time.Minute)
			continue
		}
		if v == "" {
			continue
		}
		// Niet midden in het sturen van een groot bestand.
		for i := 0; i < 60 && p.ctx.Err() == nil; i++ {
			if f, n := p.Kort(); (f != "bezig" || n == 0) && !p.opent() {
				break
			}
			select {
			case <-p.ctx.Done():
			case <-time.After(time.Minute):
			}
		}
		if err := p.Bijwerker.Herstart(); err != nil {
			log.Printf("bijwerken: %v", err)
		}
	}
}

// ───────── Mappen erbij en eraf ─────────

var (
	errBinnen  = errors.New("binnen")  // ligt in een map die al meedoet, of andersom
	errGeenMap = errors.New("geenmap") // daar kan geen map komen
	errAl      = errors.New("al")      // die map uit de cloud staat al op deze computer
)

func onder(a, b string) bool {
	r, err := filepath.Rel(strings.ToLower(b), strings.ToLower(a))
	return err == nil && r != ".." && !strings.HasPrefix(r, ".."+string(filepath.Separator))
}

// echt volgt koppelingen, ook als het laatste stuk nog niet bestaat.
func echt(pad string) string {
	if e, err := filepath.EvalSymlinks(pad); err == nil {
		return e
	}
	d := filepath.Dir(pad)
	if d == pad {
		return pad
	}
	return filepath.Join(echt(d), filepath.Base(pad))
}

// Erbij houdt een map in de cloud gelijk met een map op deze computer.
func (p *Programma) Erbij(id int64, pad string, zonder []int64, licht bool) error {
	p.ruimOp()
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.klant == nil {
		return errors.New("los")
	}
	if !filepath.IsAbs(pad) {
		return errGeenMap
	}
	pad = echt(filepath.Clean(pad))
	if filepath.Dir(pad) == pad || onder(p.map_, pad) || onder(pad, p.map_) || pad == echt(systeem.Thuis()) {
		return errGeenMap // een hele schijf, of alles van deze persoon
	}
	for _, k := range p.inst.Paren {
		if onder(pad, k.Pad) || onder(k.Pad, pad) {
			return errBinnen
		}
		if k.Map == id {
			return errAl
		}
	}
	if slices.ContainsFunc(p.inst.Opruimen, func(k gelijk.Keuze) bool { return onder(pad, k.Pad) || onder(k.Pad, pad) }) {
		return errBinnen
	}
	k := gelijk.Keuze{ID: strings.ToLower(rand.Text()[:12]), Map: id, Pad: pad, Zonder: zonder, Licht: licht}
	if oud := gelijk.LichtVan(pad); oud != "" && !slices.ContainsFunc(p.inst.Paren, func(k gelijk.Keuze) bool { return k.ID == oud }) {
		k.ID, k.Licht = oud, true // onze instellingen waren weg. De lege bestanden die er staan horen bij deze naam
	}
	if err := gelijk.Maak(&k); err != nil {
		if errors.Is(err, gelijk.ErrAndereMap) {
			return errBinnen
		}
		return err
	}
	if _, err := p.zorgLuik(k); err != nil { // meteen zeggen dat het hier niet kan
		gelijk.Vergeet(k)
		return err
	}
	p.inst.Paren = append(p.inst.Paren, k)
	// Staat hij ook in een map die al meedoet, dan hoeft hij daar niet nog een keer.
	if id != 0 {
		for i, a := range p.inst.Paren {
			if a.Map == 0 && a.ID != k.ID && !slices.Contains(a.Zonder, id) {
				p.zonder(i, append(slices.Clone(a.Zonder), id))
			}
		}
	}
	if err := p.bewaar(); err != nil {
		return err
	}
	p.begin()
	p.porren()
	return nil
}
func (p *Programma) zonder(i int, z []int64) {
	p.inst.Paren[i].Zonder = z
	if l := p.lopers[p.inst.Paren[i].ID]; l != nil {
		l.paar.StelZonder(z)
		l.paar.Wek()
	}
}

// Zonder kiest welke mappen in de cloud niet op deze computer hoeven.
func (p *Programma) Zonder(paar string, z []int64) error {
	p.mu.Lock()
	defer p.mu.Unlock()
	for i, k := range p.inst.Paren {
		if k.ID == paar {
			p.zonder(i, z)
			return p.bewaar()
		}
	}
	return errGeenMap
}

// Eraf stopt met gelijk houden. Alle bestanden blijven staan, hier en in de cloud.
func (p *Programma) Eraf(paar string) error {
	p.mu.Lock()
	i := slices.IndexFunc(p.inst.Paren, func(k gelijk.Keuze) bool { return k.ID == paar })
	if i < 0 {
		p.mu.Unlock()
		return errGeenMap
	}
	k := p.inst.Paren[i]
	p.inst.Paren = slices.Delete(p.inst.Paren, i, i+1)
	p.inst.Opruimen = append(p.inst.Opruimen, k)
	delete(p.fouten, paar)
	err := p.bewaar()
	p.mu.Unlock()
	if err != nil {
		return err
	}
	p.ruimOp()
	p.porren()
	return nil
}

// Los haalt de koppeling met de cloud weg. Alle bestanden blijven staan, behalve wat alleen in de cloud stond.
func (p *Programma) Los() error {
	p.mu.Lock()
	k, l := p.klant, p.stopAlles()
	p.klant, p.staat, p.stand = nil, los, ""
	p.inst.Opruimen = append(p.inst.Opruimen, p.inst.Paren...)
	p.inst.Cloud, p.inst.Sleutel, p.inst.Wie, p.inst.Paren, p.inst.Pauze = "", "", "", nil, 0
	err := p.bewaar()
	p.mu.Unlock()
	wacht(l)
	if k != nil {
		ctx, stop := context.WithTimeout(p.ctx, 20*time.Second)
		defer stop()
		k.KoppelLos(ctx) // lukt dat niet, dan staat hij nog in de lijst in de cloud en kan het daar
		k.Sluit()
	}
	p.ruimOp()
	p.Gedaan()
	return err
}

// Pauze tot een tijdstip (unix), -1 = tot iemand verder gaat, 0 = weer verder.
func (p *Programma) Pauzeer(tot int64) error {
	p.mu.Lock()
	p.inst.Pauze = tot
	err := p.bewaar()
	var l []*loper
	if p.pauze() {
		l = p.stopAlles()
	} else {
		p.begin()
	}
	p.mu.Unlock()
	wacht(l)
	p.porren()
	p.Gedaan()
	return err
}
