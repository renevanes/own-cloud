package bijwerken

import (
	"context"
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
)

func TestBijwerken(t *testing.T) {
	b, err := Maak("1.9", t.TempDir(), nil)
	if err != nil {
		t.Fatal(err)
	}
	if b.Sleutel.N.BitLen() < 4096 {
		t.Fatal("het certificaat hoort bij de sleutel van de app")
	}
	if echt, err := os.ReadFile("../../android/signing/eigen/certificaat.pem"); err != nil || string(echt) != string(certificaat) {
		t.Fatal("certificaat.pem hoort hetzelfde te zijn als dat van de app", err)
	}
	k, _ := rsa.GenerateKey(rand.Reader, 2048)
	b.Sleutel = &k.PublicKey
	programma := []byte("het nieuwe programma")
	som := sha256.Sum256(programma)
	l := lijst{Versie: "1.10", Bestanden: map[string]bestand{systeemNaam(): {Naam: "p.bin", Sha: hex.EncodeToString(som[:]), Grootte: int64(len(programma))}}}
	d, _ := json.Marshal(l)
	teken := func(d []byte, voor string) []byte {
		h := sha256.Sum256(append([]byte(voor), d...))
		s, _ := rsa.SignPKCS1v15(rand.Reader, k, crypto.SHA256, h[:])
		return []byte(base64.StdEncoding.EncodeToString(s) + "\n")
	}
	er := map[string][]byte{"/programma.json": d, "/programma.json.handtekening": teken(d, voor), "/p.bin": programma}
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if b, ok := er[r.URL.Path]; ok {
			w.Write(b)
		} else {
			w.WriteHeader(404)
		}
	}))
	defer s.Close()
	b.Bron = s.URL + "/"
	ctx := context.Background()
	for wat, h := range map[string][]byte{"zonder ons voorvoegsel": teken(d, ""), "van iets anders": teken([]byte("{}"), voor), "onzin": []byte("x")} {
		er["/programma.json.handtekening"] = h
		if v, err := b.Kijk(ctx); err == nil || v != "" || b.Nieuwste() != "" {
			t.Fatal("handtekening", wat)
		}
	}
	er["/programma.json.handtekening"] = teken(d, voor)
	er["/p.bin"] = []byte("iets heel anders hier")[:len(programma)]
	if _, err := b.Kijk(ctx); err == nil || b.Nieuwste() != "" {
		t.Fatal("een ander bestand hoort niet te mogen")
	}
	er["/p.bin"] = programma
	if v, err := b.Kijk(ctx); err != nil || v != "1.10" {
		t.Fatal(v, err)
	}
	p := b.Nieuwste()
	if x, _ := os.ReadFile(p); string(x) != string(programma) {
		t.Fatal(p)
	}
	// Doet hij het, dan blijft hij; begint hij drie keer niet goed, dan de vorige.
	n := *b
	n.Versie = "1.10"
	n.Goed()
	if v, err := n.Kijk(ctx); v != "" || err != nil {
		t.Fatal("al de nieuwste", v, err)
	}
	for i := range 3 {
		if b.Nieuwste() == "" {
			t.Fatal(i)
		}
	}
	if b.Nieuwste() != "" {
		t.Fatal("na drie keer hoort de vorige te draaien")
	}
	if v, _ := b.Kijk(ctx); v != "" {
		t.Fatal("en niet meteen weer dezelfde")
	}
	// Iemand zat aan het bestand.
	os.WriteFile(p, []byte(strings.Repeat("x", 20)), 0o700)
	b.zet(nu{Versie: "1.10", Naam: "eigen-cloud-1.10", Sha: l.Bestanden[systeemNaam()].Sha})
	if b.Nieuwste() != "" {
		t.Fatal("een veranderd bestand hoort niet te starten")
	}
	for _, x := range [][3]string{{"1.10", "1.9", "ja"}, {"1.9", "1.10", ""}, {"2.0", "1.99", "ja"}, {"1.9", "1.9", ""}, {"1.9.1", "1.9", "ja"}} {
		if Nieuwer(x[0], x[1]) != (x[2] == "ja") {
			t.Fatal(x)
		}
	}
}
