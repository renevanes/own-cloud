// Package bijwerken haalt een nieuwe versie van dit programma op en start die.
//
// Het programma dat iemand installeerde blijft staan waar het staat. Nieuwere versies komen in de map met gegevens, en het geïnstalleerde
// programma start de nieuwste (Nieuwste). Zo is er nooit een beheerder nodig en werkt het op elk systeem hetzelfde. Begint een nieuwe versie
// drie keer niet goed, dan slaan we die over en draait de vorige weer.
//
// Alleen wat met de sleutel van Eigen Cloud ondertekend is, wordt uitgevoerd: dezelfde sleutel als van de Android-app.
package bijwerken

import (
	"context"
	"crypto"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	_ "embed"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"time"

	"eigencloud/computer/systeem"
)

//go:embed certificaat.pem
var certificaat []byte

// Bron is waar nieuwe versies staan.
const Bron = "https://github.com/renevanes/own-cloud/releases/download/computerprogramma/"

var proefBron string // zie proef.go

// Voorvoegsel voor de handtekening, zodat een handtekening van iets anders hier nooit geldt.
const voor = "eigen-cloud-computer\n"

type bestand struct {
	Naam    string `json:"naam"`
	Sha     string `json:"sha256"`
	Grootte int64  `json:"grootte"`
}
type lijst struct {
	Versie    string             `json:"versie"`
	Bestanden map[string]bestand `json:"bestanden"` // per systeem, zoals windows-amd64
}
type nu struct {
	Versie string `json:"versie"`
	Naam   string `json:"naam"`
	Sha    string `json:"sha256"`
	Proef  int    `json:"proef"` // zo vaak begonnen zonder dat het goed ging
	Fout   bool   `json:"fout,omitempty"`
}

// Bijwerker van dit programma.
type Bijwerker struct {
	Versie  string // die nu draait
	Map     string
	Bron    string
	Klant   *http.Client
	Sleutel *rsa.PublicKey
	Opnieuw func(pad string) error
}

// Maak geeft een Bijwerker met het certificaat van Eigen Cloud.
func Maak(versie, gegevens string, opnieuw func(string) error) (*Bijwerker, error) {
	b, _ := pem.Decode(certificaat)
	if b == nil {
		return nil, errors.New("certificaat ontbreekt")
	}
	c, err := x509.ParseCertificate(b.Bytes)
	if err != nil {
		return nil, err
	}
	s, ok := c.PublicKey.(*rsa.PublicKey)
	if !ok {
		return nil, errors.New("certificaat past niet")
	}
	bron := Bron
	if proefBron != "" {
		bron = proefBron
	}
	return &Bijwerker{Versie: versie, Map: filepath.Join(gegevens, "versies"), Bron: bron, Klant: &http.Client{Timeout: 30 * time.Minute}, Sleutel: s, Opnieuw: opnieuw}, nil
}

// Nieuwer vergelijkt 1.9 en 1.10 zoals een mens dat doet.
func Nieuwer(a, b string) bool {
	x, y := strings.Split(a, "."), strings.Split(b, ".")
	for i := range max(len(x), len(y)) {
		var m, n int
		if i < len(x) {
			m, _ = strconv.Atoi(x[i])
		}
		if i < len(y) {
			n, _ = strconv.Atoi(y[i])
		}
		if m != n {
			return m > n
		}
	}
	return false
}

func systeemNaam() string {
	if runtime.GOOS == "darwin" {
		return "mac"
	}
	return runtime.GOOS + "-" + runtime.GOARCH
}

func (b *Bijwerker) haal(ctx context.Context, naam string, hoogstens int64) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, "GET", b.Bron+naam, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "Eigen-Cloud-computer")
	r, err := b.Klant.Do(req)
	if err != nil {
		return nil, err
	}
	defer r.Body.Close()
	if r.StatusCode != 200 {
		return nil, fmt.Errorf("%s: %d", naam, r.StatusCode)
	}
	d, err := io.ReadAll(io.LimitReader(r.Body, hoogstens+1))
	if err == nil && int64(len(d)) > hoogstens {
		err = errors.New(naam + " is te groot")
	}
	return d, err
}

var (
	goedeVersie = regexp.MustCompile(`^\d{1,4}(\.\d{1,6}){1,2}$`)
	goedeNaam   = regexp.MustCompile(`^[\w-]+(\.[\w-]+)*$`)
)

// Kijk haalt een nieuwere versie op als die er is, en geeft terug welke er klaarstaat.
func (b *Bijwerker) Kijk(ctx context.Context) (string, error) {
	d, err := b.haal(ctx, "programma.json", 1<<20)
	if err != nil {
		return "", err
	}
	h, err := b.haal(ctx, "programma.json.handtekening", 1<<16)
	if err != nil {
		return "", err
	}
	s, err := base64.StdEncoding.DecodeString(strings.Join(strings.Fields(string(h)), ""))
	if err != nil {
		return "", err
	}
	som := sha256.Sum256(append([]byte(voor), d...))
	if err := rsa.VerifyPKCS1v15(b.Sleutel, crypto.SHA256, som[:], s); err != nil {
		return "", errors.New("de handtekening van de nieuwe versie klopt niet")
	}
	var l lijst
	if err := json.Unmarshal(d, &l); err != nil {
		return "", err
	}
	f, ok := l.Bestanden[systeemNaam()]
	if !ok || !Nieuwer(l.Versie, b.Versie) {
		return "", nil
	}
	if !goedeVersie.MatchString(l.Versie) || !goedeNaam.MatchString(f.Naam) || f.Grootte > 200<<20 {
		return "", errors.New("vreemde lijst met versies")
	}
	if n, err := b.staat(); err == nil && n.Versie == l.Versie {
		if n.Fout {
			return "", nil // die deed het hier niet; de volgende misschien wel
		}
		if klopt(filepath.Join(b.Map, n.Naam), n.Sha) == nil {
			return n.Versie, nil
		}
	}
	p, err := b.haal(ctx, f.Naam, f.Grootte)
	if err != nil {
		return "", err
	}
	if s := sha256.Sum256(p); hex.EncodeToString(s[:]) != f.Sha {
		return "", errors.New("de nieuwe versie kwam niet heel aan")
	}
	if err := os.MkdirAll(b.Map, 0o700); err != nil {
		return "", err
	}
	naam := "eigen-cloud-" + l.Versie
	if runtime.GOOS == "windows" {
		naam += ".exe"
	}
	if err := systeem.Schrijf(filepath.Join(b.Map, naam), p, 0o700); err != nil {
		return "", err
	}
	if err := b.zet(nu{Versie: l.Versie, Naam: naam, Sha: f.Sha}); err != nil {
		return "", err
	}
	b.ruimOp(naam)
	return l.Versie, nil
}

func klopt(pad, sha string) error {
	f, err := os.Open(pad)
	if err != nil {
		return err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return err
	}
	if hex.EncodeToString(h.Sum(nil)) != sha {
		return errors.New("bestand is veranderd")
	}
	return nil
}
func (b *Bijwerker) staat() (n nu, err error) {
	d, err := os.ReadFile(filepath.Join(b.Map, "nu.json"))
	if err == nil {
		err = json.Unmarshal(d, &n)
	}
	return
}
func (b *Bijwerker) zet(n nu) error {
	d, _ := json.Marshal(n)
	return systeem.Schrijf(filepath.Join(b.Map, "nu.json"), d, 0o600)
}
func (b *Bijwerker) ruimOp(houd string) {
	l, _ := os.ReadDir(b.Map)
	eigen, _ := os.Executable()
	for _, d := range l {
		if p := filepath.Join(b.Map, d.Name()); strings.HasPrefix(d.Name(), "eigen-cloud-") && d.Name() != houd && p != eigen {
			os.Remove(p)
		}
	}
}

// Nieuwste geeft het pad van een nieuwere versie die we eerder ophaalden, of leeg. Het geïnstalleerde programma vraagt dit bij elke start.
func (b *Bijwerker) Nieuwste() string {
	n, err := b.staat()
	if err != nil || n.Fout || !Nieuwer(n.Versie, b.Versie) || !goedeNaam.MatchString(n.Naam) {
		return ""
	}
	pad := filepath.Join(b.Map, n.Naam)
	if klopt(pad, n.Sha) != nil {
		return ""
	}
	if n.Proef++; n.Proef > 3 {
		n.Fout = true
		b.zet(n)
		return ""
	}
	if b.zet(n) != nil {
		return ""
	}
	return pad
}

// Goed: deze versie draait al een tijdje, dus hij doet het.
func (b *Bijwerker) Goed() {
	if n, err := b.staat(); err == nil && n.Versie == b.Versie && n.Proef > 0 {
		n.Proef = 0
		b.zet(n)
	}
}

// Herstart begint opnieuw met de nieuwste versie.
func (b *Bijwerker) Herstart() error {
	if p := b.Nieuwste(); p != "" {
		return b.Opnieuw(p)
	}
	return nil
}
