package gelijk

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"sync"
	"time"

	"eigencloud/computer/cloud"
)

// Wolk is wat we van de cloud nodig hebben (cloud.Klant; in tests een nagemaakte).
type Wolk interface {
	Boom(ctx context.Context, id int64, vingers []string) (*cloud.Antwoord, error)
	Haal(ctx context.Context, id int64, sha string, vanaf int64, w io.Writer) error
	Nieuw(ctx context.Context, map_ int64, naam string, b cloud.Bron) (cloud.Rij, error)
	Zet(ctx context.Context, id, map_ int64, was string, b cloud.Bron) (cloud.Rij, error)
	Map(ctx context.Context, map_ int64, naam string) (cloud.Rij, error)
	Verplaats(ctx context.Context, id, map_ int64, naam string) (cloud.Rij, error)
	Weg(ctx context.Context, id int64, was string) error
}

// Regels die iemand zelf kan kiezen.
type Regels struct {
	Vraag    int    // vanaf zoveel bestanden tegelijk weggooien of veranderen vragen we eerst; 0 = nooit vragen
	Bewaar   int    // zoveel dagen blijft hier staan wat het programma weghaalde
	Computer string // staat in de naam van een andere versie
	Engels   bool
}

// Keuze is één map in de cloud met de plek op deze computer.
type Keuze struct {
	ID     string  `json:"id"`
	Map    int64   `json:"map"` // 0 = alles van jezelf
	Pad    string  `json:"pad"`
	Zonder []int64 `json:"zonder,omitempty"` // mappen in de cloud die niet op deze computer hoeven
	Licht  bool    `json:"licht,omitempty"`  // bestanden staan er wel, maar de inhoud komt pas als iemand ze opent (leeg.go)
	LeegNa int     `json:"leegNa,omitempty"` // wat iemand zoveel dagen niet gebruikte wordt weer leeg; 0 = nooit
}

// Paar houdt één Keuze gelijk. Alleen de lus zelf (Ronde, Verwerk) raakt het geheugen en de schijf aan; het halen en sturen van
// inhoud gebeurt ernaast en komt pas in een ronde op zijn plek.
type Paar struct {
	Keuze
	wolk   Wolk
	regels func() Regels
	nu     func() time.Time
	luik   *Luik
	s      schil // nil = geen lege bestanden

	g         *geheugen
	boom      *cloud.Boom
	schrijven bool
	park      *Knoop
	vouwt     bool // de schijf maakt geen verschil tussen hoofdletters en kleine letters
	inodes    bool // het nummer van een bestand op deze schijf blijft gelijk
	gekeken   bool
	systeem   string

	hashes    map[afdruk]string
	vermist   map[int64]time.Time
	mis       map[string]*Misser
	recent    [2][]tel
	over      [2]map[int64]time.Time // deze bestanden kregen net een andere inhoud, en dat ging gewoon door
	vrij      [2]time.Time           // tot dan hoeven we over andere inhoud niet weer te vragen
	tegen     time.Time              // tot dan laten we de cloud met rust: hij houdt alles van deze computer tegen
	houdt     bool
	straks    time.Time
	opgeruimd time.Time
	elders    map[int64]bool      // leeg bestand op een plek die we negeren
	nietLeeg  map[int64]time.Time // leegmaken lukte niet; niet eerder opnieuw dan dan

	mu    sync.Mutex
	loopt map[string]*taak // bij een ander onder handen, of klaar en nog niet verwerkt
	taken []*taak
	klaar []uitslag
	wek   chan struct{}
	keus  [4]map[int64]bool // antwoord op de vraag: deze mogen weg, of deze andere inhoud mag door
	terug [4]bool
	wens  map[int64]Hoe // zie Kies
	toe   Toestand
	lijst []Gebeurtenis
}

type afdruk struct {
	inode          uint64
	pad            string
	grootte, mtime int64
}
type tel struct {
	wanneer time.Time
	n       int
}

// Richting van weggooien, en van een andere inhoud.
const (
	InCloud       = 0 // hier weggegooid, moet ook in de cloud weg
	Hier          = 1 // in de cloud weggegooid, moet ook hier weg
	AndersInCloud = 2 // hier veranderd, moet ook in de cloud veranderen
	AndersHier    = 3 // in de cloud veranderd, moet ook hier veranderen
)

// Vraag: er is zoveel weggegooid of veranderd dat we eerst willen weten of dat klopt.
type Vraag struct {
	Richting    int      `json:"richting"`
	Aantal      int      `json:"aantal"`
	Voorbeelden []string `json:"voorbeelden"`
	ids         map[int64]bool
}

// Misser is iets dat nu niet lukt. Het programma probeert het vanzelf opnieuw.
type Misser struct {
	Code    string    `json:"code"`
	Pad     string    `json:"pad"`
	Bericht string    `json:"bericht,omitempty"` // in de woorden van de cloud
	Tot     time.Time `json:"-"`
	keer    int
	net     bool // deze ronde misgegaan
}

// Gebeurtenis voor de lijst met wat er net gebeurde.
type Gebeurtenis struct {
	Wat  string `json:"wat"` // gehaald, gestuurd, weg-hier, weg-cloud, verplaatst, versies
	Pad  string `json:"pad"`
	Tijd int64  `json:"tijd"`
}

// Toestand is wat het venster laat zien.
type Toestand struct {
	Bestanden  int           `json:"bestanden"`
	Wachten    int           `json:"wachten"`
	Bytes      int64         `json:"bytes"`
	Lezen      bool          `json:"lezen"` // alleen kijken: wat hier verandert gaat niet naar de cloud
	AlleenHier int           `json:"alleenHier"`
	Naam       string        `json:"naam"`
	Probleem   string        `json:"probleem,omitempty"` // het hele paar staat stil
	Missers    []Misser      `json:"missers"`
	Vragen     []Vraag       `json:"vragen"`
	Net        []Gebeurtenis `json:"net"`
	Nu         []Onderweg    `json:"nu"`
	Leeg       int           `json:"leeg"` // zoveel bestanden staan hier zonder inhoud
	LeegBytes  int64         `json:"leegBytes"`
	Vast       []int64       `json:"vast"`  // mappen die iemand altijd hier wil hebben, met wat hij net koos erbij
	Eerst      bool          `json:"eerst"` // nog nooit helemaal gelijk geweest
	Gelijk     bool          `json:"gelijk"`
}

// Problemen waardoor een paar stilstaat.
var (
	ErrMapWeg    = errors.New("mapweg")    // de map op deze computer is er niet (of de schijf is niet aangesloten)
	ErrAndereMap = errors.New("anderemap") // er staat wel een map, maar niet de onze
	ErrCloudWeg  = errors.New("cloudweg")  // de map in de cloud is er niet meer, of wordt niet meer gedeeld
	ErrGeenPlek  = errors.New("geentoegang")
)

// merk staat in de verborgen map. Een map met lege bestanden heeft Licht in plaats van Paar: een ouder programma, dat lege bestanden niet
// kent, blijft er dan van af.
type merk struct {
	Paar  string `json:"paar"`
	Licht string `json:"licht,omitempty"`
	Inode uint64 `json:"inode"`
}

func leesMerk(pad string) (merk, error) {
	var m merk
	b, err := os.ReadFile(filepath.Join(pad, EigenMap, "paar.json"))
	if err == nil && json.Unmarshal(b, &m) != nil {
		return merk{}, nil
	}
	return m, err
}

// Maak zet de map klaar op deze computer. Er mag al van alles in staan: dat voegen we samen met de cloud.
func Maak(k *Keuze) error {
	if k.ID == "" {
		k.ID = rand.Text()[:12]
	}
	pad, err := filepath.Abs(k.Pad)
	if err != nil {
		return err
	}
	k.Pad = pad
	if err := os.MkdirAll(filepath.Join(pad, EigenMap), 0o755); err != nil {
		return err
	}
	verberg(filepath.Join(pad, EigenMap))
	if m, err := leesMerk(pad); err == nil && m.Paar+m.Licht != "" && m.Paar+m.Licht != k.ID {
		return ErrAndereMap
	}
	return schrijfMerk(*k)
}
func schrijfMerk(k Keuze) error {
	waar := filepath.Join(k.Pad, EigenMap, "paar.json")
	if err := os.WriteFile(waar, []byte("{}"), 0o644); err != nil {
		return err
	}
	d, err := kijk(waar)
	if err != nil {
		return err
	}
	m := merk{Paar: k.ID, Inode: d.inode}
	if k.Licht {
		m.Paar, m.Licht = "", k.ID
	}
	b, _ := json.Marshal(m)
	return os.WriteFile(waar, b, 0o644)
}

// Klopt zegt of op deze plek nog onze map staat.
func Klopt(k Keuze) error { return (&Paar{Keuze: k, gekeken: true}).onzeMap() }

// LichtVan geeft de naam van het paar waar deze map met lege bestanden bij hoort. Dat staat in de map zelf: raken de instellingen kwijt, dan
// weten we het nog.
func LichtVan(pad string) string { m, _ := leesMerk(pad); return m.Licht }
func IsLicht(k Keuze) bool       { return k.ID != "" && LichtVan(k.Pad) == k.ID }

// Vergeet haalt het merkteken weg: de map is daarna een gewone map. Wat het programma daar bewaarde (weg) blijft staan als er iets in zit.
func Vergeet(k Keuze) {
	os.RemoveAll(filepath.Join(k.Pad, EigenMap, "deel"))
	os.Remove(filepath.Join(k.Pad, EigenMap, "paar.json"))
	os.Remove(filepath.Join(k.Pad, EigenMap, nieuwBij))
	os.Remove(filepath.Join(k.Pad, EigenMap, "weg"))
	os.Remove(filepath.Join(k.Pad, EigenMap, "onderweg"))
	os.Remove(filepath.Join(k.Pad, EigenMap))
}

// Open begint met gelijk houden. `gegevens` is de map waar het programma onthoudt hoe het was.
// Kunnen er lege bestanden zijn, dan hoort daar een open luik bij.
func Open(k Keuze, gegevens string, w Wolk, regels func() Regels, luik *Luik) (*Paar, error) {
	g, err := openGeheugen(filepath.Join(gegevens, k.ID+".jsonl"))
	if err != nil {
		return nil, err
	}
	p := &Paar{systeem: runtime.GOOS, Keuze: k, wolk: w, regels: regels, nu: time.Now, g: g, boom: cloud.NieuweBoom(), park: &Knoop{}, hashes: map[afdruk]string{}, vermist: map[int64]time.Time{}, mis: map[string]*Misser{}, loopt: map[string]*taak{}, wek: make(chan struct{}, 1), elders: map[int64]bool{}, nietLeeg: map[int64]time.Time{}, wens: map[int64]Hoe{}}
	if luik != nil {
		p.luik, p.s = luik, luik.s
		if _, err := os.Lstat(p.eigen(nieuwBij)); err == nil {
			p.nietMeerLeeg()
			if err := g.Bewaar(); err != nil {
				g.Sluit()
				return nil, err
			}
			os.Remove(p.eigen(nieuwBij))
		}
	}
	p.toe.Eerst = g.hoogst == 0
	return p, nil
}

func (p *Paar) Sluit() error { return p.g.Sluit() }

// Zorgt dat we zeker weten dat dit onze map is, voor we ook maar iets vergelijken. Een schijf die niet aangesloten is, is geen lege map.
func (p *Paar) onzeMap() error {
	m, err := leesMerk(p.Pad)
	if errors.Is(err, fs.ErrNotExist) {
		return ErrMapWeg
	}
	if err != nil {
		return fmt.Errorf("%w: %w", ErrGeenPlek, err)
	}
	if !p.Licht && m.Paar != p.ID || p.Licht && m.Licht != p.ID {
		return ErrAndereMap
	}
	if p.gekeken {
		return nil
	}
	d, err := kijk(p.eigen("paar.json"))
	if err != nil {
		return err
	}
	p.inodes = d.inode != 0 && d.inode == m.Inode
	_, err = os.Lstat(p.eigen("PAAR.JSON"))
	p.vouwt = err == nil
	for _, m := range []string{"deel", "onderweg", "weg"} {
		if err := os.MkdirAll(p.eigen(m), 0o755); err != nil {
			return err
		}
	}
	p.gekeken = true
	return nil
}

// Toestand voor het venster.
func (p *Paar) Toestand() Toestand {
	p.mu.Lock()
	defer p.mu.Unlock()
	t := p.toe
	t.Net = slices.Clone(p.lijst)
	slices.Reverse(t.Net)
	t.Nu = nil
	for _, x := range p.loopt {
		if x.soort != rekent && x.soort != vult && x.soort != leegt && !x.af { // wat gevuld wordt weet het luik
			t.Nu = append(t.Nu, x.toon())
		}
	}
	slices.SortFunc(t.Nu, func(a, b Onderweg) int { return a.start.Compare(b.start) })
	return t
}

// Beslis is het antwoord op een Vraag: ja = ook weg of ook veranderen, nee = zet terug.
func (p *Paar) Beslis(richting int, ja bool) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if richting < InCloud || richting > AndersHier {
		return
	}
	for _, v := range p.toe.Vragen {
		if v.Richting != richting {
			continue
		}
		if ja {
			p.keus[richting] = v.ids
		} else {
			p.keus[richting], p.terug[richting] = v.ids, true
		}
	}
	p.toe.Vragen = slices.DeleteFunc(slices.Clone(p.toe.Vragen), func(v Vraag) bool { return v.Richting == richting })
}

func (p *Paar) gebeurd(wat, pad string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.lijst = append(p.lijst, Gebeurtenis{wat, pad, p.nu().UnixMilli()})
	if len(p.lijst) > 60 {
		p.lijst = slices.Clone(p.lijst[len(p.lijst)-50:])
	}
}

// StelZonder verandert welke mappen niet op deze computer hoeven.
func (p *Paar) StelZonder(z []int64) { p.mu.Lock(); p.Zonder = slices.Clone(z); p.mu.Unlock() }
