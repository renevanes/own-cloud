package gelijk

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
)

type soort uint8

const (
	bestand soort = iota
	mapje
	ander // een koppeling of iets anders dat we laten staan
)

// Knoop is één bestand of map op deze computer, zoals de ronde hem zag.
type Knoop struct {
	ouder    *Knoop
	naam     string
	soort    soort
	grootte  int64
	mtime    int64
	inode    uint64
	dicht    bool // map die we niet konden lezen: wat erin zit weten we niet
	kinderen map[string]*Knoop
	e        *Basis
}

func (n *Knoop) in(m *Knoop) bool {
	for ; n != nil; n = n.ouder {
		if n == m {
			return true
		}
	}
	return false
}

// opRij geeft de kinderen in een vaste volgorde.
func (n *Knoop) opRij() []*Knoop {
	uit := make([]*Knoop, 0, len(n.kinderen))
	for _, k := range n.kinderen {
		uit = append(uit, k)
	}
	slices.SortFunc(uit, func(a, b *Knoop) int { return strings.Compare(a.naam, b.naam) })
	return uit
}

// ding is wat er in een map staat, met wat we ervan moeten weten.
type ding struct {
	naam    string
	soort   soort
	grootte int64
	mtime   int64
	inode   uint64
}

func dingVan(naam string, i fs.FileInfo) ding {
	d := ding{naam: naam, soort: ander, inode: inodeVan(i), mtime: i.ModTime().UnixNano()}
	if i.IsDir() {
		d.soort = mapje
	} else if i.Mode().IsRegular() {
		d.soort, d.grootte = bestand, i.Size()
	}
	return d
}

// kijk zegt wat er nu op een plek staat. Bij een koppeling: de koppeling zelf.
func kijk(pad string) (ding, error) {
	i, err := os.Lstat(pad)
	if err != nil {
		return ding{}, err
	}
	d := dingVan(filepath.Base(pad), i)
	if d.inode == 0 {
		d.inode = inodeVanPad(pad)
	}
	return d, nil
}

// lees leest alles onder een map. Alleen als de bovenste map zelf niet te lezen is, is dat een fout.
func (p *Paar) lees() (*Knoop, error) {
	w := &Knoop{soort: mapje, kinderen: map[string]*Knoop{}}
	if err := p.leesIn(w, p.Pad, 0); err != nil {
		return nil, err
	}
	if w.dicht {
		return nil, fs.ErrPermission
	}
	return w, nil
}
func (p *Paar) leesIn(n *Knoop, pad string, diep int) error {
	dingen, err := leesMap(pad)
	if err != nil {
		if diep == 0 {
			return err
		}
		n.dicht = true
		return nil
	}
	for _, d := range dingen {
		if Negeer(d.naam) {
			continue
		}
		k := &Knoop{ouder: n, naam: d.naam, soort: d.soort, grootte: d.grootte, mtime: d.mtime, inode: d.inode}
		if k.soort == mapje {
			k.kinderen = map[string]*Knoop{}
			if diep > 200 {
				k.dicht = true
			} else {
				p.leesIn(k, filepath.Join(pad, d.naam), diep+1)
			}
		}
		n.kinderen[p.sleutel(d.naam)] = k
	}
	return nil
}

// sleutel: welke namen op deze schijf hetzelfde zijn.
func (p *Paar) sleutel(naam string) string {
	if p.vouwt {
		return strings.ToLower(nfc(naam))
	}
	return naam
}

func (p *Paar) padVan(n *Knoop) string {
	if n.ouder == nil {
		return p.Pad
	}
	if n.ouder == p.park {
		return filepath.Join(p.eigen("onderweg"), n.parkeernaam(), n.naam)
	}
	return filepath.Join(p.padVan(n.ouder), n.naam)
}

// Relatief pad om te laten zien.
func (p *Paar) toon(n *Knoop) string {
	if n.ouder == nil {
		return ""
	}
	return filepath.Join(p.toon(n.ouder), n.naam)
}
func (p *Paar) eigen(deel ...string) string {
	return filepath.Join(append([]string{p.Pad, EigenMap}, deel...)...)
}

var errVeranderd = errors.New("intussen veranderd")

// nogZo kijkt of er op schijf nog staat wat de ronde zag. Daarna gaat er pas iets weg of overheen.
func (p *Paar) nogZo(n *Knoop) error {
	d, err := kijk(p.padVan(n))
	if errors.Is(err, fs.ErrNotExist) {
		return errVeranderd
	}
	if err != nil {
		return err
	}
	if d.soort != n.soort || d.inode != n.inode && p.inodes || n.soort == bestand && (d.grootte != n.grootte || d.mtime != n.mtime) {
		return errVeranderd
	}
	return nil
}

// nogZoHelemaal kijkt ook naar alles in een map: kwam er iets bij, dan mag hij niet in één keer weg.
func (p *Paar) nogZoHelemaal(n *Knoop) error {
	if err := p.nogZo(n); err != nil || n.soort != mapje {
		return err
	}
	dingen, err := leesMap(p.padVan(n))
	if err != nil {
		return err
	}
	for _, d := range dingen {
		if Negeer(d.naam) {
			continue
		}
		k := n.kinderen[p.sleutel(d.naam)]
		if k == nil {
			return errVeranderd
		}
		if err := p.nogZoHelemaal(k); err != nil {
			return err
		}
	}
	return nil
}
