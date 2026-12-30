package gelijk

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
)

// Basis is één bestand of map die aan beide kanten staat: hoe het was toen het gelijk was.
type Basis struct {
	ID      int64  `json:"i"`
	Ouder   int64  `json:"o"`
	Naam    string `json:"n"`           // in de cloud
	Lokaal  string `json:"l"`           // op deze computer
	Map     bool   `json:"m,omitempty"` //
	Sha     string `json:"s,omitempty"`
	Grootte int64  `json:"g,omitempty"`
	Mtime   int64  `json:"t,omitempty"` // van het bestand op deze computer, in nanoseconden
	Inode   uint64 `json:"f,omitempty"`
	Gemaakt int64  `json:"c"`
	Komt    string `json:"k,omitempty"` // deze inhoud zijn we aan het sturen; komt het antwoord nooit aan, dan herkennen we hem
	Gaat    bool   `json:"d,omitempty"` // we vragen de cloud net om dit weg te gooien
	Nog     bool   `json:"w,omitempty"` // de cloud heeft tijdelijk een andere naam; de echte moet er nog heen
	Vraagt  string `json:"v,omitempty"` // kreeg samen met veel andere ineens een andere inhoud: "?" wacht op een antwoord, "nee" moet weer worden zoals het was
	Hol     int64  `json:"h,omitempty"` // dit bestand is hier leeg, of wordt dat zo; met dit nummer in zijn merk (zie leeg.go)
	Sinds   int64  `json:"u,omitempty"` // zo lang staat de inhoud hier al, in seconden; alleen als er lege bestanden kunnen zijn. Met Hol erbij: misschien leeg, nog niet nagekeken
}

// wens is wat iemand in het venster koos voor een map, zolang het nog niet gedaan is.
type wens struct {
	ID  int64 `json:"i"`
	Hoe Hoe   `json:"a,omitempty"`
}

type regel struct {
	Zet    *Basis `json:"z,omitempty"`
	Weg    int64  `json:"x,omitempty"`
	Hoogst int64  `json:"h,omitempty"`
	Wens   *wens  `json:"v,omitempty"` // moet nog gebeuren
	Klaar  int64  `json:"k,omitempty"` // die wens is gedaan
	Aantal *int   `json:"a,omitempty"` // bovenaan een heel geheugen: zoveel regels horen erop te volgen
}

// geheugen staat in één bestand met een regel per wijziging. Is het weg of kapot, dan beginnen we leeg: dan voegen we beide kanten samen
// en gooien we niets weg.
type geheugen struct {
	pad     string
	f       *os.File
	alles   map[int64]*Basis
	in      map[int64]map[int64]*Basis
	wensen  map[int64]Hoe
	hoogst  int64 // het hoogste nummer dat de cloud ooit uitdeelde
	wacht   bytes.Buffer
	regels  int
	bestand int   // aantal bestanden (geen mappen)
	grootte int64 // van het bestand op schijf
	vorige  int64 // en voor de laatste keer schrijven: alleen wat daarna kwam kan bij uitval half zijn
}

func openGeheugen(pad string) (*geheugen, error) {
	g := &geheugen{pad: pad}
	g.leeg()
	if err := os.MkdirAll(filepath.Dir(pad), 0o700); err != nil {
		return nil, err
	}
	b, err := os.ReadFile(pad)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return nil, err
	}
	if err == nil && !g.lees(b) {
		g.leeg()
	}
	return g, g.schrijfHeel()
}
func (g *geheugen) leeg() {
	g.alles, g.in, g.wensen, g.hoogst, g.bestand = map[int64]*Basis{}, map[int64]map[int64]*Basis{}, map[int64]Hoe{}, 0, 0
}
func (g *geheugen) lees(b []byte) bool {
	s := bufio.NewScanner(bytes.NewReader(b))
	s.Buffer(nil, 1<<20)
	heel, moet, n := bytes.HasSuffix(b, []byte("\n")), -1, 0
	var regels [][]byte
	for s.Scan() {
		regels = append(regels, bytes.Clone(s.Bytes()))
	}
	if s.Err() != nil || len(regels) == 0 {
		return false
	}
	for i, r := range regels {
		var v regel
		if json.Unmarshal(r, &v) != nil {
			return i == len(regels)-1 && !heel && n > moet // alleen de laatste regel mag half zijn: de stroom viel uit tijdens het schrijven
		}
		if i == 0 {
			if v.Aantal == nil {
				return false
			}
			moet = *v.Aantal
			continue
		}
		n++
		switch {
		case v.Zet != nil && v.Zet.ID > 0 && v.Zet.Lokaal != "":
			g.plaats(v.Zet)
		case v.Weg > 0:
			g.haalWeg(v.Weg)
		case v.Hoogst > 0:
			g.hoogst = v.Hoogst
		case v.Wens != nil:
			g.wensen[v.Wens.ID] = v.Wens.Hoe
		case v.Klaar > 0:
			delete(g.wensen, v.Klaar-1)
		}
	}
	return n >= moet
}

func (g *geheugen) plaats(e *Basis) {
	g.haalWeg(e.ID)
	g.alles[e.ID] = e
	if g.in[e.Ouder] == nil {
		g.in[e.Ouder] = map[int64]*Basis{}
	}
	g.in[e.Ouder][e.ID] = e
	if !e.Map {
		g.bestand++
	}
}
func (g *geheugen) haalWeg(id int64) {
	e := g.alles[id]
	if e == nil {
		return
	}
	delete(g.alles, id)
	delete(g.in[e.Ouder], id)
	if len(g.in[e.Ouder]) == 0 {
		delete(g.in, e.Ouder)
	}
	if !e.Map {
		g.bestand--
	}
}
func (g *geheugen) noteer(r regel) {
	b, _ := json.Marshal(r)
	g.wacht.Write(append(b, '\n'))
	g.regels++
}

// Zet bewaart e. Verander nooit een Basis die er al in staat zonder dit te doen: `in` hangt van Ouder af.
func (g *geheugen) Zet(e Basis) *Basis {
	n := &e
	g.plaats(n)
	g.noteer(regel{Zet: n})
	return n
}
func (g *geheugen) Weg(id int64) {
	if g.alles[id] != nil {
		g.haalWeg(id)
		g.noteer(regel{Weg: id})
	}
}
func (g *geheugen) ZetWens(id int64, hoe Hoe) {
	g.wensen[id] = hoe
	g.noteer(regel{Wens: &wens{id, hoe}})
}
func (g *geheugen) WensKlaar(id int64) {
	delete(g.wensen, id)
	g.noteer(regel{Klaar: id + 1}) // 0 is de map met alles
}
func (g *geheugen) ZetHoogst(n int64) {
	if n != g.hoogst {
		g.hoogst = n
		g.noteer(regel{Hoogst: n})
	}
}

// Bewaar schrijft wat er sinds de vorige keer veranderde.
func (g *geheugen) Bewaar() error {
	if g.regels > 5000 && g.regels > 4*len(g.alles) {
		return g.schrijfHeel()
	}
	if g.wacht.Len() == 0 {
		return nil
	}
	if g.f == nil {
		return g.schrijfHeel()
	}
	_, err := g.f.Write(g.wacht.Bytes())
	if err == nil {
		err = g.f.Sync()
	}
	if err != nil {
		g.f.Close()
		g.f = nil // half geschreven: de volgende keer het hele bestand opnieuw
		return err
	}
	g.vorige = g.grootte
	g.grootte += int64(g.wacht.Len())
	g.wacht.Reset()
	return nil
}
func (g *geheugen) schrijfHeel() error {
	if g.f != nil {
		g.f.Close()
		g.f = nil
	}
	var b bytes.Buffer
	w := json.NewEncoder(&b)
	w.SetEscapeHTML(false)
	n := len(g.alles) + len(g.wensen) + 1
	w.Encode(regel{Aantal: &n})
	w.Encode(regel{Hoogst: max(1, g.hoogst)})
	for _, e := range g.alles {
		w.Encode(regel{Zet: e})
	}
	for id, hoe := range g.wensen {
		w.Encode(regel{Wens: &wens{id, hoe}})
	}
	f, err := os.OpenFile(g.pad+".nieuw", os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	_, err = f.Write(b.Bytes())
	if err == nil {
		err = f.Sync()
	}
	if e := f.Close(); err == nil {
		err = e
	}
	if err == nil {
		err = os.Rename(g.pad+".nieuw", g.pad)
	}
	if err != nil {
		return err
	}
	g.wacht.Reset()
	g.grootte, g.vorige = int64(b.Len()), int64(b.Len())
	g.regels = len(g.alles)
	g.f, err = os.OpenFile(g.pad, os.O_APPEND|os.O_WRONLY, 0o600)
	return err
}
func (g *geheugen) Sluit() error {
	err := g.Bewaar()
	if g.f != nil {
		g.f.Close()
		g.f = nil
	}
	return err
}
