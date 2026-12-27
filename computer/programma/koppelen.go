package programma

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"net"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"eigencloud/computer/cloud"
	"eigencloud/computer/gelijk"
	"eigencloud/computer/systeem"
)

// koppeling die net begonnen is: iemand kijkt nu in de browser naar de vraag van de cloud.
type koppeling struct {
	cloud, geheim, staat string
	tot                  time.Time
}

func willekeurig() string {
	b := make([]byte, 32)
	rand.Read(b)
	return base64.RawURLEncoding.EncodeToString(b)
}

var (
	errAdres    = errors.New("adres")  // dit is geen adres
	errBereik   = errors.New("bereik") // daar antwoordt niets
	errGeen     = errors.New("geen")   // daar staat geen Eigen Cloud
	errTeOud    = errors.New("teoud")  // die kent dit programma nog niet
	errVerlopen = errors.New("verlopen")
)

// adresVan maakt van wat iemand typt een adres. Alleen met slotje; http mag alleen naar deze computer zelf.
func adresVan(s string) (string, error) {
	s = strings.TrimSpace(s)
	if !strings.Contains(s, "://") {
		s = "https://" + s
	}
	u, err := url.Parse(s)
	if err != nil || u.Host == "" || u.User != nil || strings.ContainsAny(u.Host, " ,") {
		return "", errAdres
	}
	h := u.Hostname()
	hier := h == "localhost" || net.ParseIP(h).IsLoopback()
	if u.Scheme != "https" && !(u.Scheme == "http" && hier) || !hier && !strings.Contains(h, ".") && !strings.Contains(h, ":") {
		return "", errAdres
	}
	return u.Scheme + "://" + strings.ToLower(u.Host), nil
}

// Koppel begint met koppelen en geeft het adres waar iemand akkoord geeft. Het wachtwoord komt dus nooit in dit programma.
func (p *Programma) Koppel(ctx context.Context, waar string) (string, error) {
	adres, err := adresVan(waar)
	if err != nil {
		return "", err
	}
	k := cloud.Nieuw(adres, "", p.Versie, "nl")
	defer k.Sluit()
	ctx, stop := context.WithTimeout(ctx, 20*time.Second)
	defer stop()
	switch err := k.Ken(ctx); {
	case errors.Is(err, cloud.ErrGeen):
		return "", errGeen
	case errors.Is(err, cloud.ErrTeOud):
		return "", errTeOud
	case err != nil:
		return "", errors.Join(errBereik, err)
	}
	n := &koppeling{cloud: adres, geheim: willekeurig(), staat: willekeurig(), tot: time.Now().Add(20 * time.Minute)}
	h := sha256.Sum256([]byte(n.geheim))
	p.mu.Lock()
	p.kopp = n
	poort := p.poort
	p.mu.Unlock()
	q := url.Values{"poort": {strconv.Itoa(poort)}, "uitdaging": {base64.RawURLEncoding.EncodeToString(h[:])}, "naam": {systeem.Computer()}, "systeem": {systeem.Soort}, "staat": {n.staat}}
	return adres + "/#computer?" + strings.ReplaceAll(q.Encode(), "+", "%20"), nil
}

// Klaar: de cloud stuurde de browser hierheen terug.
func (p *Programma) Klaar(ctx context.Context, code, staat string) error {
	p.mu.Lock()
	k := p.kopp
	p.mu.Unlock()
	if k == nil || k.staat != staat || time.Now().After(k.tot) {
		return errVerlopen
	}
	klant := cloud.Nieuw(k.cloud, "", p.Versie, "nl")
	defer klant.Sluit()
	ctx, stop := context.WithTimeout(ctx, 40*time.Second)
	defer stop()
	g, err := klant.Koppel(ctx, code, k.geheim)
	if err != nil {
		return err
	}
	b, err := systeem.Versleutel([]byte(g.Sleutel))
	if err != nil {
		return err
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	p.kopp = nil
	l := p.stopAlles()
	var oud []gelijk.Keuze
	if p.inst.Cloud != k.cloud || p.inst.Wie != g.Wie { // iemand anders, of een andere cloud: de mappen van toen horen daar niet bij
		oud, p.inst.Paren = p.inst.Paren, nil
	}
	p.inst.Cloud, p.inst.Sleutel, p.inst.Computer, p.inst.Wie, p.inst.Pauze = k.cloud, base64.StdEncoding.EncodeToString(b), g.Naam, g.Wie, 0
	if err := p.bewaar(); err != nil {
		return err
	}
	go func() {
		wacht(l)
		for _, x := range oud {
			p.vergeet(x)
		}
		p.mu.Lock()
		defer p.mu.Unlock()
		if err := p.verbind(); err != nil {
			p.staat = weer
		}
		p.porren()
	}()
	return nil
}

// Fouten die het venster in gewone taal uitlegt zijn één woord.
var kort = regexp.MustCompile(`^[a-z]{2,14}$`)

func gelijkeTekst(a, b string) bool {
	return b != "" && subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1
}
