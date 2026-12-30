package gelijk

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"

	"golang.org/x/sys/unix"

	"eigencloud/computer/cloud"
)

// nepSchil doet op Linux na wat Windows met lege bestanden doet, zodat duizenden verhalen er in een paar tellen doorheen gaan. Dat het een
// leeg bestand is staat in een kenmerk van het bestand zelf en verhuist dus mee. Op Windows draaien dezelfde verhalen met het echte werk.
type nepSchil struct {
	pad  string
	luik *Luik
	mis  func() error
}
type nepStand struct {
	Merk
	Leeg, Vink bool
	Pin        pin
}

const nepKenmerk = "user.eigencloud"

func nepLees(pad string) (s nepStand, ok bool) {
	b := make([]byte, 1024)
	n, err := unix.Lgetxattr(pad, nepKenmerk, b)
	return s, err == nil && json.Unmarshal(b[:n], &s) == nil
}
func nepZet(pad string, s nepStand) error {
	b, _ := json.Marshal(s)
	return unix.Setxattr(pad, nepKenmerk, b, 0)
}

func proefLuik(k Keuze, w Wolk) (*Luik, error) {
	l := maakLuik(func() Wolk { return w }, func() {})
	l.s = &nepSchil{pad: k.Pad, luik: l, mis: func() error { return nil }}
	return l, nil
}

func (s *nepSchil) sluit() {}
func (s *nepSchil) bekijk(pad string, d *ding) {
	if d.soort == ander {
		return
	}
	if x, ok := nepLees(pad); ok {
		d.leeg, d.gemerkt, d.afgevinkt, d.vast, d.los = x.Leeg, x.ID != 0, x.Vink, x.Pin == pinVast, x.Pin == pinLos
	}
}
func (s *nepSchil) wie(pad string) (Merk, error) {
	x, ok := nepLees(pad)
	if !ok || x.ID == 0 {
		return Merk{}, errors.New("geen merk")
	}
	return x.Merk, nil
}
func (s *nepSchil) maak(pad string, m Merk, gewijzigd int64) error {
	if err := s.mis(); err != nil {
		return err
	}
	f, err := os.OpenFile(pad, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o644)
	if err != nil {
		return err
	}
	f.Close()
	x := nepStand{Merk: m, Leeg: true, Vink: true}
	if o, _ := nepLees(filepath.Dir(pad)); o.Pin == pinVast {
		x.Pin = pinVast
	}
	return s.hol(pad, x, time.UnixMilli(gewijzigd))
}
func (s *nepSchil) hol(pad string, x nepStand, d time.Time) error {
	if err := errors.Join(os.Truncate(pad, 0), os.Truncate(pad, x.Grootte), nepZet(pad, x)); err != nil {
		return err
	}
	return os.Chtimes(pad, d, d)
}
func (s *nepSchil) zelfde(pad string, n *Knoop) (nepStand, error) {
	if err := s.mis(); err != nil {
		return nepStand{}, err
	}
	d, err := kijk(pad)
	if err == nil {
		s.bekijk(pad, &d)
	}
	if err != nil || d.leeg != n.leeg || d.inode != n.inode || d.grootte != n.grootte || d.mtime != n.mtime {
		return nepStand{}, errVeranderd
	}
	x, _ := nepLees(pad)
	return x, nil
}
func (s *nepSchil) ververs(pad string, n *Knoop, m Merk, gewijzigd int64) error {
	x, err := s.zelfde(pad, n)
	if err != nil {
		return err
	}
	return s.hol(pad, nepStand{Merk: m, Leeg: true, Vink: true, Pin: x.Pin}, time.UnixMilli(gewijzigd))
}
func (s *nepSchil) vink(pad string, n *Knoop, m Merk) error {
	x, err := s.zelfde(pad, n)
	if err != nil {
		return err
	}
	x.Merk, x.Vink = m, true
	return nepZet(pad, x)
}
func (s *nepSchil) leeg(_ context.Context, pad string, n *Knoop, m Merk) error {
	x, err := s.zelfde(pad, n)
	if err != nil {
		return err
	}
	b, err := os.ReadFile(pad)
	if err != nil {
		return err
	}
	if shaVan(string(b)) != m.Sha {
		return errAndersDan
	}
	if x.Pin == pinLos {
		x.Pin = pinGeen
	}
	x.Merk, x.Leeg, x.Vink = m, true, true
	return s.hol(pad, x, time.Unix(0, n.mtime))
}
func (s *nepSchil) zetPin(pad string, wil pin) error {
	if err := s.mis(); err != nil {
		return err
	}
	x, _ := nepLees(pad)
	x.Pin = wil
	return nepZet(pad, x)
}

func (s *nepSchil) vul(ctx context.Context, pad string) error {
	x, ok := nepLees(pad)
	if !ok || !x.Leeg {
		return nil
	}
	i, err := os.Stat(pad)
	if err != nil {
		return err
	}
	d := i.ModTime()
	for {
		b := &strings.Builder{}
		err := s.luik.wolk().Haal(ctx, x.ID, x.Sha, 0, io.Writer(b))
		var f *cloud.Fout
		if errors.As(err, &f) && f.Code == 409 && f.Rij != nil {
			x.Merk, d = merkVan(*f.Rij), time.UnixMilli(f.Rij.Gewijzigd)
			if x.Grootte > 0 {
				continue
			}
			err = nil
		}
		if err != nil {
			s.luik.misging(x.ID, err)
			return errors.New("openen lukt niet")
		}
		if nu, ok := nepLees(pad); !ok || !nu.Leeg {
			return nil // intussen vervangen
		}
		x.Leeg = false
		return errors.Join(os.WriteFile(pad, []byte(b.String()), 0o644), nepZet(pad, x), os.Chtimes(pad, d, d))
	}
}

func (s *nepSchil) waar(nummer uint64) (pad string, m Merk, ok bool) {
	filepath.WalkDir(s.pad+"-buiten", func(p string, _ os.DirEntry, _ error) error {
		d, err := kijk(p)
		if x, is := nepLees(p); err == nil && d.inode == nummer && is && x.Leeg {
			pad, m, ok = p, x.Merk, true
		}
		return nil
	})
	return
}
func (s *nepSchil) gewoon(pad string) { unix.Removexattr(pad, nepKenmerk) }

// Iemand schreef in dit bestand: Windows haalt het vinkje er dan af, en leeg is het niet meer.
func geschreven(pad string) {
	if x, ok := nepLees(pad); ok {
		x.Leeg, x.Vink = false, false
		nepZet(pad, x)
	}
}
