package programma

import (
	"encoding/json"
	"errors"
	"log"
	"os"
	"path/filepath"
	"slices"
	"time"

	"eigencloud/computer/gelijk"
	"eigencloud/computer/systeem"
)

// Een lichte map: alles staat er, maar de inhoud komt pas als iemand een bestand opent (gelijk/leeg.go). Daar hoort een luik bij. Dat blijft
// open zolang dit programma draait, ook tijdens een pauze: iemand die een bestand opent kan niet wachten tot de pauze voorbij is.

// errStil: de keuze hoort in een map die nu niet gelijk gehouden wordt, bijvoorbeeld tijdens een pauze.
var errStil = errors.New("stil")

// zorgLuik geeft het luik van een map, en doet het open als dat nog niet zo was. Alleen met p.mu.
func (p *Programma) zorgLuik(k gelijk.Keuze) (*gelijk.Luik, error) {
	if !k.Licht {
		return nil, nil
	}
	if l := p.luiken[k.ID]; l != nil {
		return l, nil
	}
	l, err := gelijk.OpenLuik(k, gelijk.Bord{Naam: systeem.Naam, Versie: p.Versie, Icoon: systeem.Plek()}, p.wolk, func() { p.wek(k.ID) })
	if err != nil {
		return nil, err
	}
	p.luiken[k.ID] = l
	return l, nil
}

// wolk is de cloud van dit moment; nil als deze computer (even) nergens bij hoort.
func (p *Programma) wolk() gelijk.Wolk {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.klant == nil || p.staat == weer {
		return nil
	}
	return p.klant
}
func (p *Programma) wek(paar string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if l := p.lopers[paar]; l != nil {
		l.paar.Wek()
	}
}

// doeOpen zorgt dat elke lichte map open kan, ook als het gelijk houden stilstaat. Alleen met p.mu.
func (p *Programma) doeOpen() {
	for _, k := range p.inst.Paren {
		if k.Licht && p.luiken[k.ID] == nil && !p.bezet[k.ID] {
			_, err := p.zorgLuik(k)
			p.lukteNiet(k.ID, err)
		}
	}
}
func (p *Programma) lukteNiet(paar string, err error) {
	if err == nil {
		delete(p.fouten, paar)
		return
	}
	if p.fouten[paar] != err.Error() {
		p.fouten[paar] = err.Error()
		log.Printf("map %s: %v", paar, err)
	}
}

// sluitLuiken wacht tot niets meer gebruikt wordt. Zonder p.mu: het luik heeft dat slot zelf nodig.
func (p *Programma) sluitLuiken(welke ...string) {
	p.mu.Lock()
	var dicht []*gelijk.Luik
	for id, l := range p.luiken {
		if len(welke) == 0 || slices.Contains(welke, id) {
			dicht = append(dicht, l)
			delete(p.luiken, id)
		}
	}
	p.mu.Unlock()
	for _, l := range dicht {
		l.Sluit()
	}
}

// houdStil zet één map stil, en houdt hem stil tot `verder`. Zonder p.mu.
func (p *Programma) houdStil(paar string) (verder func()) {
	p.mu.Lock()
	p.bezet[paar] = true
	if l := p.lopers[paar]; l != nil {
		l.stop()
		p.eindigt[paar] = l.klaar
		delete(p.lopers, paar)
	}
	oud := p.eindigt[paar]
	p.mu.Unlock()
	if oud != nil {
		<-oud
	}
	return func() { p.mu.Lock(); delete(p.bezet, paar); p.begin(); p.mu.Unlock() }
}

// herstelLuiken: is de plek van een lichte map weg, dan gaat het luik dicht. Komt de plek terug, dan begint alles opnieuw.
func (p *Programma) herstelLuiken() {
	p.mu.Lock()
	var weg []string
	for id, l := range p.lopers {
		if t := l.paar.Toestand().Probleem; p.luiken[id] != nil && (t == gelijk.ErrMapWeg.Error() || t == gelijk.ErrAndereMap.Error()) {
			weg = append(weg, id)
		}
	}
	p.mu.Unlock()
	for _, id := range weg {
		verder := p.houdStil(id)
		p.sluitLuiken(id)
		verder()
	}
}

// Ruimte kiest hoe een map in de cloud (0 of de map van het paar: alles) hier staat.
func (p *Programma) Ruimte(paar string, map_ int64, hoe gelijk.Hoe) error {
	p.mu.Lock()
	i := slices.IndexFunc(p.inst.Paren, func(k gelijk.Keuze) bool { return k.ID == paar })
	if i < 0 {
		p.mu.Unlock()
		return errGeenMap
	}
	k := p.inst.Paren[i]
	if p.pauze() || p.staat == weer {
		p.mu.Unlock()
		return errStil
	}
	p.mu.Unlock()
	if map_ == 0 {
		map_ = k.Map
	}
	if !k.Licht {
		if hoe == gelijk.AltijdHier {
			return nil
		}
		if err := p.maakLicht(k); err != nil {
			return err
		}
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	l := p.lopers[paar]
	if l == nil {
		return errStil
	}
	l.paar.Kies(map_, hoe)
	l.paar.Wek()
	return nil
}

// maakLicht verandert een gewone map in een lichte. Eerst komt dat in de map zelf te staan, dan in de instellingen: stopt het ertussen, dan
// weten we het bij het begin nog (Nieuw).
func (p *Programma) maakLicht(k gelijk.Keuze) error {
	if !gelijk.KanLeeg() {
		return gelijk.ErrKanNietLeeg
	}
	defer p.houdStil(k.ID)()
	if err := gelijk.Klopt(k); err != nil {
		return err
	}
	was := k
	k.Licht = true
	if err := gelijk.Maak(&k); err != nil {
		return err
	}
	p.mu.Lock()
	_, err := p.zorgLuik(k)
	if err == nil {
		if i := slices.IndexFunc(p.inst.Paren, func(x gelijk.Keuze) bool { return x.ID == k.ID }); i >= 0 {
			p.inst.Paren[i].Licht = true
			err = p.bewaar()
		}
	}
	p.mu.Unlock()
	if err != nil {
		p.sluitLuiken(k.ID)
		return errors.Join(err, gelijk.MaakGewoon(was), gelijk.Maak(&was))
	}
	return nil
}

// opent: komt er nu iets binnen omdat iemand het opende?
func (p *Programma) opent() bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	for _, l := range p.luiken {
		if len(l.Opent()) > 0 {
			return true
		}
	}
	return false
}

// LeegNa: wat iemand zoveel dagen niet gebruikte wordt weer leeg. 0 = nooit.
func (p *Programma) LeegNa(paar string, dagen int) error {
	p.mu.Lock()
	defer p.mu.Unlock()
	for i, k := range p.inst.Paren {
		if k.ID == paar {
			p.inst.Paren[i].LeegNa = max(0, min(dagen, 3650))
			if l := p.lopers[paar]; l != nil {
				l.paar.StelLeegNa(p.inst.Paren[i].LeegNa)
				l.paar.Wek()
			}
			return p.bewaar()
		}
	}
	return errGeenMap
}

// ruimOp maakt gewone mappen van wat niet meer meedoet. Wat dat moet staat in de instellingen, dus na een stroomstoring gaat het verder.
// Eerst moet zo'n map helemaal stilstaan: lege bestanden gaan daar weg, en dat mag niet op weggooien lijken.
func (p *Programma) ruimOp() {
	p.ruimt.Lock()
	defer p.ruimt.Unlock()
	p.mu.Lock()
	lijst := slices.Clone(p.inst.Opruimen)
	p.mu.Unlock()
	for _, k := range lijst {
		verder := p.houdStil(k.ID)
		p.sluitLuiken(k.ID)
		if err := gelijk.MaakGewoon(k); err != nil {
			log.Printf("map %s gewoon maken: %v", k.ID, err) // later nog eens
		} else {
			gelijk.Vergeet(k)
			os.Remove(filepath.Join(p.map_, "paren", k.ID+".jsonl"))
			p.mu.Lock()
			p.inst.Opruimen = slices.DeleteFunc(p.inst.Opruimen, func(x gelijk.Keuze) bool { return x.ID == k.ID })
			if err := p.bewaar(); err != nil {
				log.Print(err)
			}
			p.mu.Unlock()
		}
		verder()
	}
}

// ErrNogBezig: het programma stopt nog niet.
var ErrNogBezig = errors.New("nogbezig")

// MaakAllesGewoon is voor als het programma van de computer gaat: zonder dit programma gaan lege bestanden niet open.
func MaakAllesGewoon() error {
	d, err := systeem.Gegevens()
	if err != nil {
		return err
	}
	var i Instellingen
	b, err := os.ReadFile(filepath.Join(d, "instellingen.json"))
	if err != nil || json.Unmarshal(b, &i) != nil {
		return nil // nooit gebruikt
	}
	licht := slices.DeleteFunc(append(i.Paren, i.Opruimen...), func(k gelijk.Keuze) bool { return !k.Licht && !gelijk.IsLicht(k) })
	if len(licht) > 0 && !systeem.Alleen(time.Minute) { // het draait nog, en zou dan denken dat iemand alles weggooit
		return ErrNogBezig
	}
	for _, k := range licht {
		err = errors.Join(err, gelijk.MaakGewoon(k))
	}
	return err
}
