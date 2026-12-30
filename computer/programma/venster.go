package programma

import (
	"context"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"net"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"eigencloud/computer/cloud"
	"eigencloud/computer/gelijk"
	"eigencloud/computer/systeem"
)

// De schermen, in elke taal. scripts/computer-scherm.ts maakt ze uit computer/venster.
//
//go:embed all:uit
var schermen embed.FS

// Vast adres, zodat de knop in de cloud het kan vinden. Is het bezet, dan het volgende.
const eerstePoort = 21747

type vindplaats struct {
	Poort   int    `json:"poort"`
	Toegang string `json:"toegang"`
}

// Luister opent het venster op deze computer. Alleen deze computer kan erbij, en alleen wie de toegang heeft uit het bestand van deze persoon.
func (p *Programma) Luister() (func(), error) {
	var l net.Listener
	var err error
	for poort := eerstePoort; poort < eerstePoort+10; poort++ {
		if l, err = net.Listen("tcp4", fmt.Sprintf("127.0.0.1:%d", poort)); err == nil {
			break
		}
	}
	if err != nil {
		if l, err = net.Listen("tcp4", "127.0.0.1:0"); err != nil {
			return nil, err
		}
	}
	p.poort, p.toegang = l.Addr().(*net.TCPAddr).Port, willekeurig()
	b, _ := json.Marshal(vindplaats{p.poort, p.toegang})
	if err := systeem.Schrijf(filepath.Join(p.map_, "venster.json"), b, 0o600); err != nil {
		return nil, err
	}
	s := &http.Server{Handler: p.deur(p.wegen()), ReadHeaderTimeout: 10 * time.Second, IdleTimeout: time.Minute}
	go s.Serve(l)
	return func() { s.Close(); os.Remove(filepath.Join(p.map_, "venster.json")) }, nil
}

// Adres van het venster, met de toegang erin.
func (p *Programma) Adres() string {
	return fmt.Sprintf("http://127.0.0.1:%d/in?toegang=%s", p.poort, p.toegang)
}

// AlOpen geeft het adres van het venster als het programma al draait.
func AlOpen() (string, bool) {
	d, err := systeem.Gegevens()
	if err != nil {
		return "", false
	}
	b, err := os.ReadFile(filepath.Join(d, "venster.json"))
	var v vindplaats
	if err != nil || json.Unmarshal(b, &v) != nil {
		return "", false
	}
	k := http.Client{Timeout: 3 * time.Second}
	basis := fmt.Sprintf("http://127.0.0.1:%d", v.Poort)
	req, _ := http.NewRequest("GET", basis+"/api/stand", nil)
	req.AddCookie(&http.Cookie{Name: koek, Value: v.Toegang})
	r, err := k.Do(req)
	if err != nil {
		return "", false
	}
	r.Body.Close()
	return basis + "/in?toegang=" + v.Toegang, r.StatusCode == 200
}

// Stop vraagt het programma dat draait om te stoppen.
func Stop() {
	adres, ok := AlOpen()
	if !ok {
		return
	}
	u, _ := url.Parse(adres)
	req, _ := http.NewRequest("POST", "http://"+u.Host+"/api/stop", strings.NewReader("{}"))
	req.Header.Set("X-Eigen", "1")
	req.AddCookie(&http.Cookie{Name: koek, Value: u.Query().Get("toegang")})
	k := http.Client{Timeout: 10 * time.Second}
	if r, err := k.Do(req); err == nil {
		r.Body.Close()
	}
	for range 100 {
		if _, ok := AlOpen(); !ok {
			return
		}
		time.Sleep(100 * time.Millisecond)
	}
}

const koek = "eigen_cloud_computer"

// deur: alleen dit adres (een vreemde site kan met een eigen naam naar 127.0.0.1 wijzen), nooit in een kader, en niets van buiten.
func (p *Programma) deur(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Host != fmt.Sprintf("127.0.0.1:%d", p.poort) {
			http.Error(w, "nee", http.StatusMisdirectedRequest)
			return
		}
		k := w.Header()
		k.Set("Content-Security-Policy", "default-src 'self'; style-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
		k.Set("X-Content-Type-Options", "nosniff")
		k.Set("Referrer-Policy", "no-referrer")
		k.Set("Cache-Control", "no-store")
		k.Set("Cross-Origin-Opener-Policy", "same-origin")
		k.Set("Cross-Origin-Resource-Policy", "same-origin")
		// Een andere site kan wel een verzoek hierheen sturen, maar deze kopregel niet meegeven.
		if r.Method != "GET" && (r.Method != "POST" || r.Header.Get("X-Eigen") != "1" || r.Header.Get("Origin") != "" && r.Header.Get("Origin") != "http://"+r.Host) {
			http.Error(w, "nee", http.StatusForbidden)
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
		h.ServeHTTP(w, r)
	})
}
func (p *Programma) binnen(r *http.Request) bool {
	c, err := r.Cookie(koek)
	return err == nil && gelijkeTekst(c.Value, p.toegang)
}
func (p *Programma) laatBinnen(w http.ResponseWriter) {
	http.SetCookie(w, &http.Cookie{Name: koek, Value: p.toegang, Path: "/", HttpOnly: true, SameSite: http.SameSiteLaxMode, MaxAge: 30 * 24 * 3600})
}

func antwoord(w http.ResponseWriter, v any, err error) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	if err != nil {
		code := 400
		f := map[string]string{"fout": err.Error()}
		var c *cloud.Fout
		if errors.As(err, &c) {
			f = map[string]string{"fout": "cloud", "bericht": c.Bericht}
		} else if !kort.MatchString(err.Error()) {
			f = map[string]string{"fout": "anders", "bericht": err.Error()}
			if e, _, ok := strings.Cut(err.Error(), "\n"); ok && kort.MatchString(e) {
				f["fout"] = e
			}
		}
		w.WriteHeader(code)
		json.NewEncoder(w).Encode(f)
		return
	}
	if v == nil {
		v = map[string]bool{"ok": true}
	}
	json.NewEncoder(w).Encode(v)
}

// lees een vraag van het venster; doe zegt wat er moet gebeuren.
func post[T any](p *Programma, open bool, doe func(context.Context, T) (any, error)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !open && !p.binnen(r) {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		var in T
		if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
			antwoord(w, nil, errors.New("vraag"))
			return
		}
		uit, err := doe(r.Context(), in)
		antwoord(w, uit, err)
	}
}
func krijg(p *Programma, doe func(*http.Request) (any, error)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !p.binnen(r) {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		uit, err := doe(r)
		antwoord(w, uit, err)
	}
}

func (p *Programma) wegen() http.Handler {
	m := http.NewServeMux()
	m.HandleFunc("GET /in", func(w http.ResponseWriter, r *http.Request) {
		if gelijkeTekst(r.URL.Query().Get("toegang"), p.toegang) {
			p.laatBinnen(w)
		}
		http.Redirect(w, r, "/", http.StatusSeeOther)
	})
	m.HandleFunc("GET /klaar", func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		if err := p.Klaar(r.Context(), q.Get("code"), q.Get("staat")); err != nil {
			f := "cloud"
			if errors.Is(err, errVerlopen) {
				f = "verlopen"
			}
			http.Redirect(w, r, "/?fout="+f, http.StatusSeeOther)
			return
		}
		p.laatBinnen(w)
		http.Redirect(w, r, "/", http.StatusSeeOther)
	})
	m.HandleFunc("GET /", p.scherm)
	m.HandleFunc("GET /api/stand", krijg(p, func(*http.Request) (any, error) { return p.alles(), nil }))
	m.HandleFunc("GET /api/mappen", krijg(p, func(r *http.Request) (any, error) {
		var id int64
		fmt.Sscan(r.URL.Query().Get("in"), &id)
		p.mu.Lock()
		k := p.klant
		p.mu.Unlock()
		if k == nil {
			return nil, errors.New("los")
		}
		ctx, stop := context.WithTimeout(r.Context(), 30*time.Second)
		defer stop()
		return k.Mappen(ctx, id)
	}))
	m.HandleFunc("GET /api/hier", krijg(p, func(r *http.Request) (any, error) { return hier(r.URL.Query().Get("pad")) }))
	// De knop in de cloud opent /koppel. Dat mag zonder toegang, maar alleen zolang deze computer nog nergens bij hoort, en pas na een tik hier.
	m.HandleFunc("POST /api/koppel", func(w http.ResponseWriter, r *http.Request) {
		p.mu.Lock()
		mag := p.staat == los || p.staat == weer
		p.mu.Unlock()
		if !mag {
			antwoord(w, nil, errors.New("algekoppeld"))
			return
		}
		post(p, true, func(ctx context.Context, in struct{ Cloud string }) (any, error) {
			u, err := p.Koppel(ctx, in.Cloud)
			return map[string]string{"url": u}, err
		})(w, r)
	})
	m.HandleFunc("GET /api/vrij", func(w http.ResponseWriter, r *http.Request) {
		p.mu.Lock()
		defer p.mu.Unlock()
		antwoord(w, map[string]any{"los": p.staat == los || p.staat == weer, "computer": systeem.Computer()}, nil)
	})
	m.HandleFunc("POST /api/los", post(p, false, func(context.Context, struct{}) (any, error) { return nil, p.Los() }))
	m.HandleFunc("POST /api/erbij", post(p, false, func(ctx context.Context, in struct {
		Map    int64
		Pad    string
		Zonder []int64
		Nieuw  string // maak in de cloud eerst een map met deze naam
		Licht  bool   // de inhoud pas ophalen als iemand een bestand opent
	}) (any, error) {
		if in.Nieuw != "" {
			p.mu.Lock()
			k := p.klant
			p.mu.Unlock()
			if k == nil {
				return nil, errors.New("los")
			}
			r, err := k.Map(ctx, 0, in.Nieuw)
			if err != nil {
				return nil, err
			}
			in.Map = r.ID
		}
		return nil, p.Erbij(in.Map, in.Pad, in.Zonder, in.Licht)
	}))
	m.HandleFunc("POST /api/zonder", post(p, false, func(_ context.Context, in struct {
		Paar   string
		Zonder []int64
	}) (any, error) {
		return nil, p.Zonder(in.Paar, in.Zonder)
	}))
	m.HandleFunc("POST /api/ruimte", post(p, false, func(_ context.Context, in struct {
		Paar   string
		Map    int64
		Hoe    string
		LeegNa *int
	}) (any, error) {
		if in.LeegNa != nil {
			return nil, p.LeegNa(in.Paar, *in.LeegNa)
		}
		hoe, ok := map[string]gelijk.Hoe{"openen": gelijk.BijOpenen, "hier": gelijk.AltijdHier, "vrij": gelijk.Vrijmaken}[in.Hoe]
		if !ok {
			return nil, errors.New("vraag")
		}
		return nil, p.Ruimte(in.Paar, in.Map, hoe)
	}))
	m.HandleFunc("POST /api/eraf", post(p, false, func(_ context.Context, in struct{ Paar string }) (any, error) { return nil, p.Eraf(in.Paar) }))
	m.HandleFunc("POST /api/beslis", post(p, false, func(_ context.Context, in struct {
		Paar     string
		Richting int
		Weg      bool
	}) (any, error) {
		p.mu.Lock()
		defer p.mu.Unlock()
		if l := p.lopers[in.Paar]; l != nil {
			l.paar.Beslis(in.Richting, in.Weg)
			l.paar.Wek()
		}
		return nil, nil
	}))
	m.HandleFunc("POST /api/pauze", post(p, false, func(_ context.Context, in struct{ Minuten int }) (any, error) {
		tot := int64(in.Minuten)
		if tot > 0 {
			tot = time.Now().Unix() + tot*60
		}
		return nil, p.Pauzeer(tot)
	}))
	m.HandleFunc("POST /api/open", post(p, false, func(_ context.Context, in struct{ Paar, Wat, Pad string }) (any, error) {
		p.mu.Lock()
		i := slices.IndexFunc(p.inst.Paren, func(k gelijk.Keuze) bool { return k.ID == in.Paar })
		if i < 0 {
			p.mu.Unlock()
			return nil, errGeenMap
		}
		pad := p.inst.Paren[i].Pad
		p.mu.Unlock()
		if in.Wat == "weg" {
			pad = filepath.Join(pad, gelijk.EigenMap, "weg")
		} else if in.Pad != "" { // de map waar dit bestand in staat
			if d := filepath.Dir(filepath.Join(pad, in.Pad)); onder(d, pad) {
				pad = d
			}
		}
		return nil, systeem.OpenMap(pad)
	}))
	m.HandleFunc("POST /api/instellen", post(p, false, func(_ context.Context, in struct {
		Vraag, Bewaar *int
		Taal          *string
		Mee, Bijwerk  *bool
	}) (any, error) {
		return nil, p.stelIn(in.Vraag, in.Bewaar, in.Taal, in.Mee, in.Bijwerk)
	}))
	m.HandleFunc("POST /api/bijwerken", post(p, false, func(ctx context.Context, _ struct{}) (any, error) {
		if p.Bijwerker == nil {
			return map[string]string{"versie": ""}, nil
		}
		v, err := p.Bijwerker.Kijk(ctx)
		if err == nil && v != "" {
			time.AfterFunc(time.Second, func() { p.Bijwerker.Herstart() })
		}
		return map[string]string{"versie": v}, err
	}))
	m.HandleFunc("POST /api/stop", post(p, false, func(context.Context, struct{}) (any, error) {
		time.AfterFunc(200*time.Millisecond, p.StopNu)
		return nil, nil
	}))
	return m
}

func (p *Programma) stelIn(vraag, bewaar *int, taal *string, mee, bijwerk *bool) error {
	p.mu.Lock()
	defer p.mu.Unlock()
	if vraag != nil {
		p.inst.Vraag = max(0, min(*vraag, 1_000_000))
	}
	if bewaar != nil {
		p.inst.Bewaar = max(1, min(*bewaar, 3650))
	}
	if taal != nil && slices.Contains([]string{"", "nl", "en"}, *taal) {
		p.inst.Taal = *taal
	}
	if bijwerk != nil {
		p.inst.Bijwerk = *bijwerk
	}
	if mee != nil {
		if err := systeem.Meestarten(*mee, p.Pad); err != nil {
			return err
		}
		p.inst.Mee = *mee
	}
	p.Gedaan()
	return p.bewaar()
}

// Mee zorgt dat meestarten naar dit programma wijst, als iemand dat wil.
func (p *Programma) Mee() {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.inst.Mee && p.inst.Cloud != "" {
		systeem.Meestarten(true, p.Pad)
	}
}

type paarStand struct {
	gelijk.Keuze
	gelijk.Toestand
	Fout  string `json:"fout,omitempty"`
	Loopt bool   `json:"loopt"`
}

func (p *Programma) alles() any {
	p.mu.Lock()
	defer p.mu.Unlock()
	paren := []paarStand{}
	for _, k := range p.inst.Paren {
		s := paarStand{Keuze: k, Fout: p.fouten[k.ID]}
		if l := p.lopers[k.ID]; l != nil {
			s.Toestand, s.Loopt = l.paar.Toestand(), true
		}
		if l := p.luiken[k.ID]; l != nil {
			s.Nu = append(l.Opent(), s.Nu...)
		}
		paren = append(paren, s)
	}
	return map[string]any{
		"staat": p.staat, "fout": p.fout, "cloud": p.inst.Cloud, "computer": p.inst.Computer, "wie": p.inst.Wie, "versie": p.Versie, "paren": paren,
		"pauze": p.inst.Pauze, "gepauzeerd": p.pauze(), "thuis": systeem.Thuis(), "teken": string(filepath.Separator), "systeem": systeem.Soort, "bijwerkbaar": p.Bijwerker != nil, "kanLicht": gelijk.KanLeeg(),
		"instellingen": map[string]any{"vraag": p.inst.Vraag, "bewaar": p.inst.Bewaar, "taal": p.inst.Taal, "mee": p.inst.Mee, "bijwerken": p.inst.Bijwerk},
	}
}

// hier geeft de mappen op deze computer, om er een uit te kiezen.
func hier(pad string) (any, error) {
	if pad == "" {
		pad = systeem.Thuis()
	}
	pad = filepath.Clean(pad)
	if !filepath.IsAbs(pad) {
		return nil, errGeenMap
	}
	l, err := os.ReadDir(pad)
	if err != nil {
		if errors.Is(err, fs.ErrPermission) {
			return nil, errors.New("geentoegang")
		}
		return nil, errGeenMap
	}
	mappen := []string{}
	for _, d := range l {
		if d.IsDir() && !strings.HasPrefix(d.Name(), ".") && !strings.HasPrefix(d.Name(), "$") {
			mappen = append(mappen, d.Name())
		}
	}
	boven := filepath.Dir(pad)
	if boven == pad {
		boven = ""
	}
	return map[string]any{"pad": pad, "boven": boven, "mappen": mappen}, nil
}

var soorten = map[string]string{".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8"}

func (p *Programma) scherm(w http.ResponseWriter, r *http.Request) {
	naam := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
	if naam == "" || naam == "koppel" {
		naam = "index.html"
	}
	b, err := schermen.ReadFile("uit/" + p.taalNu() + "/" + naam)
	if err != nil {
		b, err = schermen.ReadFile("uit/nl/" + naam)
	}
	if err != nil {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", soorten[path.Ext(naam)])
	w.Write(b)
}
func (p *Programma) taalNu() string { p.mu.Lock(); defer p.mu.Unlock(); return p.taal() }
