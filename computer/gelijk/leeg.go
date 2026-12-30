package gelijk

import (
	"context"
	"errors"
	"slices"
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
	gelijk(pad string, n *Knoop, m Merk) error                   // dit is zoals in de cloud: het systeem toont er een vinkje bij
	leeg(ctx context.Context, pad string, n *Knoop, m Merk) error
	vul(ctx context.Context, pad string) error
	vast(pad string, aan bool) error // "altijd op dit apparaat"
	sluit()
}

var (
	ErrKanNietLeeg = errors.New("leegkanniet") // dit systeem of deze schijf kent geen lege bestanden
	ErrAnderBaas   = errors.New("anderbaas")   // een ander programma, zoals OneDrive, beheert deze map al
	errAndersDan   = errors.New("de inhoud is hier anders dan in de cloud")
)

// Luik haalt de inhoud van een leeg bestand op het moment dat iemand het opent. Het staat los van het gelijk houden en blijft dus ook tijdens
// een pauze open.
type Luik struct {
	wolk   func() Wolk
	nieuws func() // er is iets geopend
	s      schil
	Nieuw  bool // het systeem kende deze map nog niet

	mu   sync.Mutex
	open map[int64]*opening
	n    int64
}
type opening struct {
	pad     string
	grootte int64
	gedaan  atomic.Int64
	start   time.Time
}

func maakLuik(wolk func() Wolk, nieuws func()) *Luik {
	return &Luik{wolk: wolk, nieuws: nieuws, open: map[int64]*opening{}}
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
