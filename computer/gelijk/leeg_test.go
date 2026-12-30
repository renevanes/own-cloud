package gelijk

import (
	"context"
	"errors"
	"os"
	"runtime"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// Kende het systeem de map niet meer, dan zijn de lege bestanden weg zonder dat iemand ze weggooide.
func TestNietMeerLeeg(t *testing.T) {
	if runtime.GOOS != "linux" {
		t.Skip("op Windows doet TestEchtOpenen dit met het echte werk")
	}
	x := nieuweProef(t)
	x.c.schrijf("Map/leeg.txt", "een")
	x.c.schrijf("vol.txt", "twee")
	x.maakLicht()
	x.gelijk()
	if s, err := x.lees("vol.txt"); s != "twee" || err != nil {
		t.Fatal(s, err)
	}
	x.gelijk()
	if !x.isLeeg("Map/leeg.txt") || x.isLeeg("vol.txt") {
		t.Fatal("alleen wat iemand opende hoort hier te staan")
	}
	x.valUit()
	x.doe(zetNieuw(x.k))
	x.doe(os.Remove(x.naar("Map/leeg.txt")))
	x.doe(os.Remove(x.naar("vol.txt"))) // dit gooide iemand echt weg
	x.open()
	x.gelijk()
	if !x.isLeeg("Map/leeg.txt") || x.c.vind("Map/leeg.txt") == nil {
		t.Fatal("een leeg bestand hoort terug te komen")
	}
	if x.c.vind("vol.txt") != nil {
		t.Fatal("wat hier echt stond en weg is hoort in de cloud naar de prullenbak te gaan")
	}
	if _, err := os.Lstat(x.p.eigen(nieuwBij)); err == nil {
		t.Fatal("dat hoort maar één keer")
	}
	// Daarna is weggooien weer gewoon weggooien.
	x.doe(os.Remove(x.naar("Map/leeg.txt")))
	x.gelijk()
	if x.c.vind("Map/leeg.txt") != nil {
		t.Fatal("nu gooide iemand het echt weg")
	}
}

// lastig: iets anders heeft een bestand open, en laat het pas na een paar keer los.
type lastig struct {
	schil
	n atomic.Int32
}

func (l *lastig) leeg(ctx context.Context, pad string, n *Knoop, m Merk) error {
	if strings.HasSuffix(pad, "vast.txt") && l.n.Add(-1) >= 0 {
		return errors.New("in gebruik")
	}
	return l.schil.leeg(ctx, pad, n, m)
}

// Ruimte vrijmaken terwijl een ander het bestand vasthoudt: dat gaat vanzelf nog eens, ook als er verder niets gebeurt.
func TestInGebruik(t *testing.T) {
	x := nieuweProef(t)
	x.maakLicht()
	x.c.schrijf("vast.txt", "deze zit even vast")
	x.c.schrijf("los.txt", "deze niet")
	x.gelijk()
	for _, n := range []string{"vast.txt", "los.txt"} {
		if _, err := x.lees(n); err != nil {
			t.Fatal(err)
		}
	}
	x.gelijk()
	l := &lastig{schil: x.p.s}
	l.n.Store(1)
	x.p.s, x.p.nu = l, time.Now
	x.p.Kies(0, Vrijmaken)
	ctx, stop := context.WithCancel(context.Background())
	klaar := make(chan struct{})
	go func() {
		x.p.Draai(ctx, Omgeving{Plek: make(chan struct{}, 4), Fout: func(error) {}, Wacht: func() time.Duration { return time.Second }, Kijk: func() time.Duration { return time.Hour }})
		close(klaar)
	}()
	for eind := time.Now().Add(20 * time.Second); x.p.Toestand().Leeg != 2; time.Sleep(50 * time.Millisecond) {
		if time.Now().After(eind) {
			t.Errorf("niet leeg: %+v", x.p.Toestand())
			break
		}
	}
	stop()
	<-klaar
}
