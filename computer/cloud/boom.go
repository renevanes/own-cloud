// Package cloud praat met de eigen cloud van de gebruiker (src/computers in deze repository).
package cloud

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strconv"
)

// Vakken: beide kanten verdelen de bestanden op nummer over vakken en vergelijken per vak een vingerafdruk (src/computers/boom.ts).
const Vakken = 256

// Rij is één bestand of map in de cloud. Ouder 0 = bovenaan.
type Rij struct {
	ID, Ouder int64
	Naam      string
	Map       bool
	Grootte   int64
	Sha       string
	Gewijzigd int64
	Gemaakt   int64
}

// UnmarshalJSON leest [nummer, ouder, naam, map, grootte, sha256, gewijzigd, gemaakt].
func (r *Rij) UnmarshalJSON(b []byte) error {
	var v []json.RawMessage
	if err := json.Unmarshal(b, &v); err != nil {
		return err
	}
	if len(v) < 8 {
		return errors.New("onvolledige regel uit de cloud")
	}
	var isMap int
	for i, naar := range []any{&r.ID, &r.Ouder, &r.Naam, &isMap, &r.Grootte, &r.Sha, &r.Gewijzigd, &r.Gemaakt} {
		if err := json.Unmarshal(v[i], naar); err != nil {
			return err
		}
	}
	r.Map = isMap == 1
	if r.ID <= 0 || r.Ouder < 0 || r.Naam == "" || r.Naam == "." || r.Naam == ".." || (!r.Map && len(r.Sha) != 64) {
		return fmt.Errorf("vreemde regel uit de cloud: %d", r.ID)
	}
	return nil
}

func (r Rij) regel(b []byte) []byte {
	getal := func(n int64) { b = strconv.AppendInt(b, n, 10); b = append(b, '\t') }
	getal(r.ID)
	getal(r.Ouder)
	b = append(append(b, r.Naam...), '\t')
	if r.Map {
		getal(1)
	} else {
		getal(0)
	}
	getal(r.Grootte)
	b = append(append(b, r.Sha...), '\t')
	getal(r.Gewijzigd)
	b = strconv.AppendInt(b, r.Gemaakt, 10)
	return append(b, '\n')
}

// Boom is alles onder één map in de cloud, zoals wij het kennen.
type Boom struct {
	vakken  [Vakken]map[int64]Rij
	vingers [Vakken]string // leeg = opnieuw uitrekenen
	in      map[int64]map[int64]struct{}
	aantal  int
}

func NieuweBoom() *Boom { return &Boom{in: map[int64]map[int64]struct{}{}} }

func (b *Boom) Aantal() int { return b.aantal }
func (b *Boom) Geef(id int64) (Rij, bool) {
	r, ok := b.vakken[vak(id)][id]
	return r, ok
}
func (b *Boom) Heeft(id int64) bool { _, ok := b.Geef(id); return ok }
func vak(id int64) int              { return int(uint64(id) % Vakken) }

func (b *Boom) Zet(r Rij) {
	b.Weg(r.ID)
	v := vak(r.ID)
	if b.vakken[v] == nil {
		b.vakken[v] = map[int64]Rij{}
	}
	b.vakken[v][r.ID], b.vingers[v] = r, ""
	if b.in[r.Ouder] == nil {
		b.in[r.Ouder] = map[int64]struct{}{}
	}
	b.in[r.Ouder][r.ID] = struct{}{}
	b.aantal++
}
func (b *Boom) Weg(id int64) {
	v := vak(id)
	r, ok := b.vakken[v][id]
	if !ok {
		return
	}
	delete(b.vakken[v], id)
	delete(b.in[r.Ouder], id)
	if len(b.in[r.Ouder]) == 0 {
		delete(b.in, r.Ouder)
	}
	b.vingers[v] = ""
	b.aantal--
}

// WegMetAlles haalt een map weg met alles erin.
func (b *Boom) WegMetAlles(id int64) {
	for _, k := range b.In(id) {
		b.WegMetAlles(k.ID)
	}
	b.Weg(id)
}

// In geeft wat er in een map zit, op nummer.
func (b *Boom) In(id int64) []Rij {
	uit := make([]Rij, 0, len(b.in[id]))
	for k := range b.in[id] {
		r, _ := b.Geef(k)
		uit = append(uit, r)
	}
	slices.SortFunc(uit, func(x, y Rij) int { return int(x.ID - y.ID) })
	return uit
}
func (b *Boom) Alles() []Rij {
	uit := make([]Rij, 0, b.aantal)
	for _, v := range b.vakken {
		for _, r := range v {
			uit = append(uit, r)
		}
	}
	slices.SortFunc(uit, func(x, y Rij) int { return int(x.ID - y.ID) })
	return uit
}

// Vingers van elk vak, om mee te sturen.
func (b *Boom) Vingers() []string {
	uit := make([]string, Vakken)
	for i := range uit {
		if b.vingers[i] == "" {
			b.vingers[i] = vinger(b.vakken[i])
		}
		uit[i] = b.vingers[i]
	}
	return uit
}
func vinger(v map[int64]Rij) string {
	ids := make([]int64, 0, len(v))
	for id := range v {
		ids = append(ids, id)
	}
	slices.Sort(ids)
	var alles []byte
	for _, id := range ids {
		alles = v[id].regel(alles)
	}
	return kort(alles)
}
func kort(b []byte) string {
	h := sha256.Sum256(b)
	return base64.RawURLEncoding.EncodeToString(h[:])[:16]
}

// Kenmerk van alles wat in een map zit. De cloud gooit de map alleen weg als hij op hetzelfde uitkomt (vingerVan in src/computers/boom.ts).
func (b *Boom) Kenmerk(id int64) string {
	var alles []Rij
	var loop func(int64)
	loop = func(m int64) {
		for _, r := range b.In(m) {
			alles = append(alles, r)
			if r.Map {
				loop(r.ID)
			}
		}
	}
	loop(id)
	slices.SortFunc(alles, func(x, y Rij) int { return int(x.ID - y.ID) })
	var regels []byte
	for _, r := range alles {
		regels = fmt.Appendf(regels, "%d\t%s\n", r.ID, r.Sha)
	}
	return kort(regels)
}

// Antwoord op de vraag wat er veranderde: alleen de vakken die verschillen, heel.
type Antwoord struct {
	Stand     string         `json:"stand"`
	Laatste   int64          `json:"laatste"`
	Schrijven bool           `json:"schrijven"`
	Naam      string         `json:"naam"`
	Aantal    int            `json:"aantal"`
	Vakken    map[string]Vak `json:"vakken"`
}
type Vak struct {
	Vinger string `json:"vinger"`
	Rijen  []Rij  `json:"rijen"`
}

// Verwerk zet een antwoord in de boom. Klopt er iets niet, dan verandert er niets: wat hier ontbreekt, zou op de computer weggaan.
func (b *Boom) Verwerk(a *Antwoord) error {
	n := b.aantal
	nieuw := map[int]map[int64]Rij{}
	for naam, v := range a.Vakken {
		i, err := strconv.Atoi(naam)
		if err != nil || i < 0 || i >= Vakken {
			return errors.New("vreemd antwoord van de cloud")
		}
		m := make(map[int64]Rij, len(v.Rijen))
		for _, r := range v.Rijen {
			if vak(r.ID) != i {
				return errors.New("vreemd antwoord van de cloud")
			}
			m[r.ID] = r
		}
		if vinger(m) != v.Vinger {
			return errors.New("de lijst uit de cloud kwam niet heel aan")
		}
		nieuw[i] = m
		n += len(m) - len(b.vakken[i])
	}
	if n != a.Aantal {
		return errors.New("de lijst uit de cloud is niet compleet")
	}
	for i, m := range nieuw {
		for id := range b.vakken[i] {
			b.Weg(id)
		}
		for _, r := range m {
			b.Zet(r)
		}
	}
	return nil
}
