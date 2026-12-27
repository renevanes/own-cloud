package gelijk

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"maps"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"

	"eigencloud/computer/cloud"
)

// nep is een cloud in het geheugen, met dezelfde regels als src/computers en src/bestanden/store.ts.
type nep struct {
	mu         sync.Mutex
	rijen      map[int64]cloud.Rij
	inhoud     map[string]string
	laatste    int64
	klok       int64
	lezen      bool
	mis        func(wat string) (voor, na error) // storingen
	tussendoor func()
	weg        int // hoeveel keer Weg
	verstuurd  int
}

func nieuweNep() *nep { return &nep{rijen: map[int64]cloud.Rij{}, inhoud: map[string]string{}} }
func shaVan(s string) string {
	h := sha256.Sum256([]byte(s))
	return hex.EncodeToString(h[:])
}

var serverRommel = regexp.MustCompile(`(?i)^(\._.*|\.DS_Store|\.Spotlight-V100|\.Trashes|\.fseventsd|\.metadata_never_index.*|Thumbs\.db|desktop\.ini)$`)

func (c *nep) begin(wat string) (func(*error), error) {
	if c.tussendoor != nil {
		c.tussendoor()
	}
	var voor, na error
	if c.mis != nil {
		voor, na = c.mis(wat)
	}
	if voor != nil {
		return nil, voor
	}
	c.mu.Lock()
	return func(err *error) {
		c.mu.Unlock()
		if *err == nil && na != nil {
			*err = na
		}
	}, nil
}
func nee(code int, rij *cloud.Rij) error {
	return &cloud.Fout{Code: code, Bericht: "nee " + strconv.Itoa(code), Rij: rij}
}
func (c *nep) kinderen(id int64) []cloud.Rij {
	var uit []cloud.Rij
	for _, r := range c.rijen {
		if r.Ouder == id {
			uit = append(uit, r)
		}
	}
	slices.SortFunc(uit, func(a, b cloud.Rij) int { return int(a.ID - b.ID) })
	return uit
}
func (c *nep) opNaam(id int64, naam string) *cloud.Rij {
	for _, r := range c.kinderen(id) {
		if r.Naam == naam {
			return &r
		}
	}
	return nil
}
func (c *nep) isMap(id int64) bool { return id == 0 || c.rijen[id].Map }
func (c *nep) onder(wat, id int64) bool {
	for wat != 0 {
		if wat == id {
			return true
		}
		wat = c.rijen[wat].Ouder
	}
	return id == 0
}
func (c *nep) boom(id int64) *cloud.Boom {
	b := cloud.NieuweBoom()
	var loop func(int64)
	loop = func(m int64) {
		for _, r := range c.kinderen(m) {
			if serverRommel.MatchString(r.Naam) {
				continue
			}
			b.Zet(r)
			loop(r.ID)
		}
	}
	loop(id)
	return b
}
func (c *nep) Boom(_ context.Context, id int64, vingers []string) (a *cloud.Antwoord, err error) {
	klaar, err := c.begin("boom")
	if err != nil {
		return nil, err
	}
	defer klaar(&err)
	if !c.isMap(id) {
		return nil, nee(404, nil)
	}
	b := c.boom(id)
	a = &cloud.Antwoord{Laatste: c.laatste, Schrijven: !c.lezen, Aantal: b.Aantal(), Vakken: map[string]cloud.Vak{}}
	per := map[int][]cloud.Rij{}
	for _, r := range b.Alles() {
		per[int(r.ID%cloud.Vakken)] = append(per[int(r.ID%cloud.Vakken)], r)
	}
	for i, v := range b.Vingers() {
		if v != vingers[i] {
			a.Vakken[strconv.Itoa(i)] = cloud.Vak{Vinger: v, Rijen: per[i]}
		}
	}
	return a, nil
}
func (c *nep) Haal(_ context.Context, id int64, sha string, vanaf int64, w io.Writer) error {
	klaar, err := c.begin("haal")
	if err != nil {
		return err
	}
	r, ok := c.rijen[id]
	s := c.inhoud[r.Sha]
	klaar(&err)
	if !ok {
		return nee(404, nil)
	}
	if r.Sha != sha {
		return nee(409, &r)
	}
	if err != nil { // halverwege afgebroken
		io.WriteString(w, s[vanaf:vanaf+(int64(len(s))-vanaf)/2])
		return err
	}
	_, err = io.WriteString(w, s[vanaf:])
	return err
}
func (c *nep) lees(b cloud.Bron) (string, error) {
	x, err := io.ReadAll(io.NewSectionReader(b.Lees, 0, b.Grootte))
	if err != nil {
		return "", err
	}
	if shaVan(string(x)) != b.Sha {
		return "", nee(422, nil)
	}
	c.verstuurd++
	return string(x), nil
}
func (c *nep) nieuw(r cloud.Rij) cloud.Rij {
	c.laatste++
	c.klok++
	r.ID, r.Gemaakt = c.laatste, c.klok
	c.rijen[r.ID] = r
	return r
}
func (c *nep) Nieuw(_ context.Context, m int64, naam string, b cloud.Bron) (rij cloud.Rij, err error) {
	klaar, err := c.begin("nieuw")
	if err != nil {
		return rij, err
	}
	defer klaar(&err)
	if !c.isMap(m) {
		return rij, nee(404, nil)
	}
	s, err := c.lees(b)
	if err != nil {
		return rij, err
	}
	if o := c.opNaam(m, naam); o != nil {
		if o.Map || o.Sha != b.Sha {
			return rij, nee(409, o)
		}
		return *o, nil
	}
	c.inhoud[b.Sha] = s
	return c.nieuw(cloud.Rij{Ouder: m, Naam: naam, Grootte: b.Grootte, Sha: b.Sha, Gewijzigd: b.Datum}), nil
}
func (c *nep) Zet(_ context.Context, id, _ int64, was string, b cloud.Bron) (rij cloud.Rij, err error) {
	klaar, err := c.begin("zet")
	if err != nil {
		return rij, err
	}
	defer klaar(&err)
	r, ok := c.rijen[id]
	if !ok {
		return rij, nee(404, nil)
	}
	if r.Sha != was && r.Sha != b.Sha {
		return rij, nee(409, &r)
	}
	s, err := c.lees(b)
	if err != nil {
		return rij, err
	}
	c.inhoud[b.Sha] = s
	r.Sha, r.Grootte, r.Gewijzigd = b.Sha, b.Grootte, b.Datum
	c.rijen[id] = r
	return r, nil
}
func (c *nep) Map(_ context.Context, m int64, naam string) (rij cloud.Rij, err error) {
	klaar, err := c.begin("map")
	if err != nil {
		return rij, err
	}
	defer klaar(&err)
	if !c.isMap(m) {
		return rij, nee(404, nil)
	}
	if o := c.opNaam(m, naam); o != nil {
		if !o.Map {
			return rij, nee(409, o)
		}
		return *o, nil
	}
	return c.nieuw(cloud.Rij{Ouder: m, Naam: naam, Map: true}), nil
}
func (c *nep) Verplaats(_ context.Context, id, m int64, naam string) (rij cloud.Rij, err error) {
	klaar, err := c.begin("verplaats")
	if err != nil {
		return rij, err
	}
	defer klaar(&err)
	r, ok := c.rijen[id]
	if !ok || !c.isMap(m) {
		return rij, nee(404, nil)
	}
	if o := c.opNaam(m, naam); o != nil && o.ID != id {
		return rij, nee(409, o)
	}
	if c.onder(m, id) {
		return rij, nee(400, nil)
	}
	r.Ouder, r.Naam = m, naam
	c.rijen[id] = r
	return r, nil
}
func (c *nep) Weg(_ context.Context, id int64, was string) (err error) {
	klaar, err := c.begin("weg")
	if err != nil {
		return err
	}
	defer klaar(&err)
	r, ok := c.rijen[id]
	if !ok {
		return nil
	}
	is := r.Sha
	if r.Map {
		is = c.boom(0).Kenmerk(id)
	}
	if is != was {
		return nee(409, &r)
	}
	c.weg++
	c.gooi(id)
	return nil
}
func (c *nep) gooi(id int64) {
	for _, k := range c.kinderen(id) {
		c.gooi(k.ID)
	}
	delete(c.rijen, id)
}

// Wat iemand in de cloud zelf doet.
func (c *nep) schrijf(pad, inhoud string) int64 {
	deel := strings.Split(pad, "/")
	m := int64(0)
	for _, d := range deel[:len(deel)-1] {
		if o := c.opNaam(m, d); o != nil {
			m = o.ID
		} else {
			m = c.nieuw(cloud.Rij{Ouder: m, Naam: d, Map: true}).ID
		}
	}
	naam := deel[len(deel)-1]
	if naam == "" {
		return m
	}
	c.inhoud[shaVan(inhoud)] = inhoud
	c.klok++
	if o := c.opNaam(m, naam); o != nil {
		r := *o
		r.Sha, r.Grootte, r.Gewijzigd = shaVan(inhoud), int64(len(inhoud)), 1_700_000_000_000+c.klok
		c.rijen[r.ID] = r
		return r.ID
	}
	return c.nieuw(cloud.Rij{Ouder: m, Naam: naam, Sha: shaVan(inhoud), Grootte: int64(len(inhoud)), Gewijzigd: 1_700_000_000_000 + c.klok}).ID
}
func (c *nep) vind(pad string) *cloud.Rij {
	m := int64(0)
	var o *cloud.Rij
	for _, d := range strings.Split(pad, "/") {
		if o = c.opNaam(m, d); o == nil {
			return nil
		}
		m = o.ID
	}
	return o
}

// plat: elk pad met zijn inhoud; een map eindigt op / en heeft geen inhoud.
func (c *nep) plat() map[string]string {
	uit := map[string]string{}
	var loop func(int64, string)
	loop = func(id int64, voor string) {
		for _, r := range c.kinderen(id) {
			if r.Map {
				uit[voor+r.Naam+"/"] = ""
				loop(r.ID, voor+r.Naam+"/")
			} else {
				uit[voor+r.Naam] = c.inhoud[r.Sha]
			}
		}
	}
	loop(0, "")
	return uit
}

var errNet = errors.New("geen verbinding")

func sleutels(m map[string]string) []string { return slices.Sorted(maps.Keys(m)) }
