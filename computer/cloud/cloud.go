package cloud

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Fout is een antwoord van de cloud dat nee zegt. Geen verbinding is een gewone error.
type Fout struct {
	Code    int
	Bericht string `json:"error"`
	Rij     *Rij   `json:"rij"` // wat er nu staat
	Tot     *int64 `json:"tot"` // bij een bestand in stukken: hoever we zijn
	Rem     bool   `json:"rem"` // de cloud houdt alles van deze computer tegen, niet alleen dit bestand (src/ineens)
}

func (f *Fout) Error() string { return f.Bericht }

var errVreemd = errors.New("onverwacht antwoord")

// Code van een fout van de cloud, 0 als het iets anders is.
func Code(err error) int {
	var f *Fout
	if errors.As(err, &f) {
		return f.Code
	}
	return 0
}

// Tegengehouden: er worden ineens veel bestanden onleesbaar, en de cloud wacht op een antwoord van de persoon zelf.
func Tegengehouden(err error) bool {
	var f *Fout
	return errors.As(err, &f) && f.Rem
}

// Tijdelijk: later nog eens proberen heeft zin.
func Tijdelijk(err error) bool {
	c := Code(err)
	return c == 0 || c == 429 || (c >= 500 && c != 507)
}

// Klant is de verbinding met één cloud.
type Klant struct {
	Adres   string // https://cloud.voorbeeld.nl
	Sleutel string
	Versie  string
	Taal    string
	http    *http.Client
}

func Nieuw(adres, sleutel, versie, taal string) *Klant {
	t := http.DefaultTransport.(*http.Transport).Clone()
	t.DialContext = (&net.Dialer{Timeout: 15 * time.Second, KeepAlive: 30 * time.Second}).DialContext
	t.ResponseHeaderTimeout, t.MaxIdleConnsPerHost = 3*time.Minute, 8
	return &Klant{Adres: strings.TrimRight(adres, "/"), Sleutel: sleutel, Versie: versie, Taal: taal, http: &http.Client{Transport: t, CheckRedirect: func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse // de sleutel gaat nooit mee naar een ander adres
	}}}
}

// Sluit laat open verbindingen los.
func (k *Klant) Sluit() { k.http.CloseIdleConnections() }

// waakt breekt af als er te lang niets beweegt. Een vaste grens kan niet: een groot bestand mag uren duren.
type waakt struct {
	r    io.Reader
	klok *time.Timer
	mu   sync.Mutex
}

const stil = 2 * time.Minute

func (w *waakt) Read(p []byte) (int, error) {
	n, err := w.r.Read(p)
	w.mu.Lock()
	w.klok.Reset(stil)
	w.mu.Unlock()
	return n, err
}

func (k *Klant) vraag(ctx context.Context, methode, pad string, q url.Values, lijf io.Reader, grootte int64, soort string, kop map[string]string) (*http.Response, func(), error) {
	adres := k.Adres + "/dav/computer/" + pad
	if len(q) > 0 {
		adres += "?" + q.Encode()
	}
	ctx, stop := context.WithCancelCause(ctx)
	klok := time.AfterFunc(4*time.Minute, func() { stop(errors.New("de cloud antwoordt niet")) })
	klaar := func() { klok.Stop(); stop(nil) }
	if lijf != nil && grootte > 0 {
		lijf = &waakt{r: lijf, klok: klok}
	}
	req, err := http.NewRequestWithContext(ctx, methode, adres, lijf)
	if err != nil {
		klaar()
		return nil, nil, err
	}
	if lijf != nil {
		req.ContentLength = grootte
		if grootte == 0 {
			req.Body = http.NoBody
		}
		req.Header.Set("Content-Type", soort)
	}
	if k.Sleutel != "" {
		req.Header.Set("Authorization", "Bearer "+k.Sleutel)
	}
	req.Header.Set("User-Agent", "Eigen-Cloud-computer/"+k.Versie)
	req.Header.Set("Accept-Language", k.Taal)
	for n, w := range kop {
		req.Header.Set(n, w)
	}
	r, err := k.http.Do(req)
	if err != nil {
		if o := context.Cause(ctx); o != nil && !errors.Is(o, context.Canceled) {
			err = o
		}
		klaar()
		return nil, nil, err
	}
	if r.StatusCode >= 300 {
		defer klaar()
		defer r.Body.Close()
		b, _ := io.ReadAll(io.LimitReader(r.Body, 64<<10))
		f := &Fout{Code: r.StatusCode}
		if json.Unmarshal(b, f) != nil || f.Bericht == "" {
			// Geen antwoord van onze cloud, maar van iets ervoor (een hotelnetwerk, een storing): dat zegt niets over de bestanden.
			if r.StatusCode < 500 {
				return nil, nil, fmt.Errorf("%w (%d)", errVreemd, r.StatusCode)
			}
			f.Bericht = fmt.Sprintf("De cloud gaf een storing (%d)", r.StatusCode)
		}
		return nil, nil, f
	}
	r.Body = struct {
		io.Reader
		io.Closer
	}{&waakt{r: r.Body, klok: klok}, r.Body}
	return r, klaar, nil
}

func (k *Klant) json(ctx context.Context, methode, pad string, q url.Values, in, uit any) error {
	var lijf io.Reader
	var n int64
	if in != nil {
		b, err := json.Marshal(in)
		if err != nil {
			return err
		}
		lijf, n = bytes.NewReader(b), int64(len(b))
	}
	return k.stuur(ctx, methode, pad, q, lijf, n, "application/json", uit)
}
func (k *Klant) stuur(ctx context.Context, methode, pad string, q url.Values, lijf io.Reader, n int64, soort string, uit any) error {
	r, klaar, err := k.vraag(ctx, methode, pad, q, lijf, n, soort, nil)
	if err != nil {
		return err
	}
	defer klaar()
	defer r.Body.Close()
	if !strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") {
		return errors.New("onverwacht antwoord: dit is geen Eigen Cloud")
	}
	if uit == nil {
		_, err = io.Copy(io.Discard, r.Body)
		return err
	}
	return json.NewDecoder(r.Body).Decode(uit)
}

// Gekoppeld is wat het koppelen oplevert.
type Gekoppeld struct{ ID, Sleutel, Naam, Wie string }

func (k *Klant) Koppel(ctx context.Context, code, geheim string) (g Gekoppeld, err error) {
	err = k.json(ctx, "POST", "koppel", nil, map[string]string{"code": code, "geheim": geheim}, &g)
	return
}
func (k *Klant) KoppelLos(ctx context.Context) error {
	return k.json(ctx, "DELETE", "koppel", nil, nil, nil)
}

// Stand is wat de cloud over deze computer laat zien.
type Stand struct {
	Fase      string   `json:"fase"`
	Bestanden int      `json:"bestanden"`
	Bezig     int      `json:"bezig"`
	Mislukt   int      `json:"mislukt"`
	Mappen    []string `json:"mappen"`
	Versie    string   `json:"versie"`
}
type StandAntwoord struct{ Bestanden, Naam, Wie string }

func (k *Klant) Stand(ctx context.Context, s Stand) (a StandAntwoord, err error) {
	s.Versie = k.Versie
	if s.Mappen == nil {
		s.Mappen = []string{}
	}
	err = k.json(ctx, "POST", "stand", nil, s, &a)
	return
}

type Keuze struct {
	Naam   string `json:"naam"`
	Mappen []struct {
		ID     int64  `json:"id"`
		Naam   string `json:"naam"`
		Dieper bool   `json:"dieper"`
	} `json:"mappen"`
	Gedeeld []struct {
		ID        int64  `json:"id"`
		Naam      string `json:"naam"`
		Van       string `json:"van"`
		Schrijven bool   `json:"schrijven"`
	} `json:"gedeeld"`
}

func (k *Klant) Mappen(ctx context.Context, in int64) (uit Keuze, err error) {
	err = k.json(ctx, "GET", "mappen", url.Values{"in": {getal(in)}}, nil, &uit)
	return
}
func (k *Klant) Boom(ctx context.Context, id int64, vingers []string) (*Antwoord, error) {
	var a Antwoord
	err := k.json(ctx, "POST", "boom", nil, map[string]any{"map": id, "vingers": vingers}, &a)
	return &a, err
}

// Haal schrijft de inhoud vanaf een plek naar w. Eén keer proberen; wie verder wil begint waar het ophield.
func (k *Klant) Haal(ctx context.Context, id int64, sha string, vanaf int64, w io.Writer) error {
	kop := map[string]string{}
	if vanaf > 0 {
		kop["Range"] = fmt.Sprintf("bytes=%d-", vanaf)
	}
	r, klaar, err := k.vraag(ctx, "GET", "inhoud/"+getal(id), url.Values{"sha": {sha}}, nil, 0, "", kop)
	if err != nil {
		return err
	}
	defer klaar()
	defer r.Body.Close()
	if (vanaf > 0) != (r.StatusCode == http.StatusPartialContent) {
		return errors.New("de cloud gaf een ander stuk dan gevraagd")
	}
	_, err = io.Copy(w, r.Body)
	return err
}

// Bron is een bestand op deze computer dat naar de cloud gaat.
type Bron struct {
	Sha     string
	Grootte int64
	Datum   int64 // milliseconden
	Lees    io.ReaderAt
}

// Groter dan dit gaat in stukken, zodat het na een onderbreking verder kan.
const (
	heel = 16 << 20
	stuk = 16 << 20
)

func getal(n int64) string { return strconv.FormatInt(n, 10) }

type rijAntwoord struct{ Rij Rij }

func (k *Klant) zet(ctx context.Context, pad string, q url.Values, map_ int64, b Bron) (Rij, error) {
	q.Set("sha", b.Sha)
	q.Set("datum", getal(max(0, b.Datum)))
	var a rijAntwoord
	if b.Grootte <= heel {
		err := k.stuur(ctx, "PUT", pad, q, io.NewSectionReader(b.Lees, 0, b.Grootte), b.Grootte, "application/octet-stream", &a)
		return a.Rij, err
	}
	id, err := k.inStukken(ctx, map_, b)
	if err != nil {
		return Rij{}, err
	}
	q.Set("stuk", id)
	err = k.stuur(ctx, "PUT", pad, q, http.NoBody, 0, "application/octet-stream", &a)
	return a.Rij, err
}

var stukken sync.Map // sha256+grootte → nummer van wat er al (deels) staat, zolang het programma draait

func (k *Klant) inStukken(ctx context.Context, map_ int64, b Bron) (string, error) {
	sleutel := fmt.Sprintf("%s %s %d %d", k.Adres, b.Sha, b.Grootte, map_)
	var tot int64
	id := ""
	if al, ok := stukken.Load(sleutel); ok {
		var a struct{ Tot int64 }
		if err := k.json(ctx, "GET", "stuk/"+al.(string), nil, nil, &a); err == nil {
			id, tot = al.(string), a.Tot
		} else if Tijdelijk(err) {
			return "", err
		}
	}
	if id == "" {
		var a struct{ ID string }
		if err := k.json(ctx, "POST", "stuk", nil, map[string]int64{"map": map_, "grootte": b.Grootte}, &a); err != nil {
			return "", err
		}
		id = a.ID
		stukken.Store(sleutel, id)
	}
	for mis := 0; tot < b.Grootte; {
		n := min(stuk, b.Grootte-tot)
		var a struct{ Tot int64 }
		err := k.stuur(ctx, "PUT", "stuk/"+id, url.Values{"vanaf": {getal(tot)}}, io.NewSectionReader(b.Lees, tot, n), n, "application/octet-stream", &a)
		if err == nil {
			tot, mis = a.Tot, 0
			continue
		}
		var f *Fout
		if errors.As(err, &f) && f.Code == 409 && f.Tot != nil && mis < 3 {
			tot, mis = *f.Tot, mis+1
			continue
		}
		if Code(err) == 404 {
			stukken.Delete(sleutel)
			return "", errors.New("de cloud begon opnieuw; dit bestand gaat zo nog een keer")
		}
		return "", err
	}
	stukken.Delete(sleutel)
	return id, nil
}

func (k *Klant) Nieuw(ctx context.Context, map_ int64, naam string, b Bron) (Rij, error) {
	return k.zet(ctx, "nieuw", url.Values{"map": {getal(map_)}, "naam": {naam}}, map_, b)
}

// Zet nieuwe inhoud in een bestand, als er nog in staat wat we kenden. map_ zegt van wie de ruimte is.
func (k *Klant) Zet(ctx context.Context, id, map_ int64, was string, b Bron) (Rij, error) {
	return k.zet(ctx, "inhoud/"+getal(id), url.Values{"was": {was}}, map_, b)
}
func (k *Klant) Map(ctx context.Context, map_ int64, naam string) (Rij, error) {
	var a rijAntwoord
	err := k.json(ctx, "POST", "map", nil, map[string]any{"map": map_, "naam": naam}, &a)
	return a.Rij, err
}
func (k *Klant) Verplaats(ctx context.Context, id, map_ int64, naam string) (Rij, error) {
	var a rijAntwoord
	err := k.json(ctx, "POST", "verplaats", nil, map[string]any{"id": id, "map": map_, "naam": naam}, &a)
	return a.Rij, err
}
func (k *Klant) Weg(ctx context.Context, id int64, was string) error {
	return k.json(ctx, "POST", "weg", nil, map[string]any{"id": id, "was": was}, nil)
}

var (
	ErrGeen  = errors.New("daar staat geen Eigen Cloud")
	ErrTeOud = errors.New("deze cloud kent het programma nog niet")
)

// Ken kijkt of op dit adres een cloud staat waar dit programma mee kan praten.
func (k *Klant) Ken(ctx context.Context) error {
	r, klaar, err := k.vraag(ctx, "GET", "mappen", nil, nil, 0, "", nil)
	if err == nil {
		r.Body.Close()
		klaar()
		return ErrGeen // zonder sleutel hoort hier nee te komen
	}
	switch Code(err) {
	case 401:
		return nil
	case 404:
		return ErrTeOud
	case 0:
		if errors.Is(err, errVreemd) {
			return ErrGeen
		}
	}
	return err
}
