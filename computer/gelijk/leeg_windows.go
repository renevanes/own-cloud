package gelijk

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"hash"
	"io"
	"log"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"

	"eigencloud/computer/cloud"
)

// Lege bestanden op Windows: het onderdeel dat OneDrive ook gebruikt (de Cloud Files API, cfapi.h). Windows weet zelf dat een bestand nog
// geen inhoud heeft en vraagt ons erom zodra iemand het opent. Een beheerder of een gekochte handtekening is er niet voor nodig.
var (
	cldapi       = windows.NewLazySystemDLL("cldapi.dll")
	cfRegister   = cldapi.NewProc("CfRegisterSyncRoot")
	cfUnregister = cldapi.NewProc("CfUnregisterSyncRoot")
	cfConnect    = cldapi.NewProc("CfConnectSyncRoot")
	cfDisconnect = cldapi.NewProc("CfDisconnectSyncRoot")
	cfExecute    = cldapi.NewProc("CfExecute")
	cfCreate     = cldapi.NewProc("CfCreatePlaceholders")
	cfOpen       = cldapi.NewProc("CfOpenFileWithOplock")
	cfReference  = cldapi.NewProc("CfReferenceProtectedHandle")
	cfWin32      = cldapi.NewProc("CfGetWin32HandleFromProtectedHandle")
	cfRelease    = cldapi.NewProc("CfReleaseProtectedHandle")
	cfClose      = cldapi.NewProc("CfCloseHandle")
	cfConvert    = cldapi.NewProc("CfConvertToPlaceholder")
	cfUpdate     = cldapi.NewProc("CfUpdatePlaceholder")
	cfHydrate    = cldapi.NewProc("CfHydratePlaceholder")
	cfPin        = cldapi.NewProc("CfSetPinState")
	cfInfo       = cldapi.NewProc("CfGetPlaceholderInfo")
	cfRootInfo   = cldapi.NewProc("CfGetSyncRootInfoByPath")
	cfRevert     = cldapi.NewProc("CfRevertPlaceholder")
	openByID     = windows.NewLazySystemDLL("kernel32.dll").NewProc("OpenFileById")
	cfState      = cldapi.NewProc("CfGetPlaceholderStateFromAttributeTag")
	laatZien     = windows.NewLazySystemDLL("ntdll.dll").NewProc("RtlSetProcessPlaceholderCompatibilityMode")
)

// De vormen uit cfapi.h, voor een 64-bits systeem. Een lege plek (_) staat er waar de compiler van Windows er ook een laat.
type (
	cfRegistratie struct {
		grootte       uint32
		naam, versie  *uint16
		wortel        *byte
		wortelLengte  uint32
		bestand       *byte
		bestandLengte uint32
		aanbieder     windows.GUID
	}
	cfRegels struct {
		grootte                      uint32
		vullen, vullenBij            uint16
		opsommen, opsommenBij        uint16
		gelijk, harde, beheerDoorWie uint32
	}
	cfTerug struct {
		soort uint32
		doe   uintptr
	}
	cfVraag struct {
		grootte            uint32
		verbinding         int64
		eigen              uintptr
		volumeGuid, volume *uint16
		volumeNummer       uint32
		wortelNummer       int64
		wortel             *byte
		wortelLengte       uint32
		nummer             int64
		bestandGrootte     int64
		merk               *byte
		merkLengte         uint32
		pad                *uint16
		sleutel            int64
		voorrang           uint8
		verband, proces    uintptr
		vraag              int64
	}
	cfStuk struct { // wat er bij een vraag om inhoud, of het afbreken daarvan, hoort
		grootte       uint32
		vlaggen       uint64 // alleen de onderste helft telt
		vanaf, lengte int64
	}
	cfDoe struct {
		grootte, soort  uint32
		verbinding      int64
		sleutel         int64
		verband, status uintptr
		vraag           int64
	}
	cfInhoud struct {
		grootte, _    uint32
		vlaggen       uint32
		uitslag       uint32
		inhoud        *byte
		vanaf, lengte int64
	}
	cfOpnieuw struct {
		grootte    uint32
		vlaggen    uint64
		opgave     *cfOpgave
		merk       *byte
		merkLengte uint32
	}
	cfOpgave struct {
		gemaakt, gelezen, geschreven, anders int64
		kenmerken                            uint32
		grootte                              int64
	}
	cfNieuw struct {
		naam       *uint16
		opgave     cfOpgave
		merk       *byte
		merkLengte uint32
		vlaggen    uint32
		uitslag    uint32
		usn        int64
	}
)

const (
	kenmerkVast      = 0x00080000 // altijd op dit apparaat
	kenmerkLos       = 0x00100000 // ruimte vrijmaken
	kenmerkLeeg      = 0x00400000 // de inhoud komt pas bij het lezen
	reparseCloud     = 0x9000001A
	reparseHoe       = 0x0000F000
	statusGeenNet    = 0xC000CF11
	statusSlot       = 0xC000CF0F
	statusMislukt    = 0xC000CF12
	statusAfgebroken = 0xC000CF16
	cloudInUse       = syscall.Errno(391)
	cloudNietGelijk  = syscall.Errno(377)
	cloudAfgebroken  = syscall.Errno(393)
	cloudGestopt     = syscall.Errno(398)
	cloudVastgezet   = syscall.Errno(392)
	cloudAlBaas      = syscall.Errno(380)
	cloudGeenWortel  = syscall.Errno(390)
)

// hr maakt van het antwoord van Windows een gewone fout, zodat we hem herkennen (schijf vol, bezet, geen toegang).
func hr(p *windows.LazyProc, a ...uintptr) error {
	r, _, _ := p.Call(a...)
	if int32(r) >= 0 {
		return nil
	}
	if uint32(r)&0xFFFF0000 == 0x80070000 {
		return &os.SyscallError{Syscall: p.Name, Err: syscall.Errno(r & 0xFFFF)}
	}
	return &os.SyscallError{Syscall: p.Name, Err: syscall.Errno(uint32(r))}
}
func adres[T any](p *T) uintptr { return uintptr(unsafe.Pointer(p)) }
func tekst(s string) *uint16    { p, _ := windows.UTF16PtrFromString(s); return p }

// Voor sommige programma's verzwijgt Windows dat een bestand leeg is; wij willen het weten.
func init() {
	if laatZien.Find() == nil {
		laatZien.Call(2)
	}
}
func cloudStand(kenmerken, soort uint32) uint32 {
	if cfState.Find() != nil {
		return 0
	}
	r, _, _ := cfState.Call(uintptr(kenmerken), uintptr(soort))
	return uint32(r)
}

const pasNaUnix = 116444736000000000 // van 1601 naar 1970, in stukjes van 100 ns
func windowsTijd(ms int64) int64     { return ms*10_000 + pasNaUnix }

// Deze tekst zegt Windows wie we zijn; hij blijft bij elke versie hetzelfde.
var aanbieder = windows.GUID{Data1: 0x6a5d2c1e, Data2: 0x3f4b, Data3: 0x4c8a, Data4: [8]byte{0x9b, 0x1e, 0xe1, 0x6e, 0xc1, 0x0d, 0x21, 0x74}}

// 4: geef ons het hele pad. 8: lezen we zelf per ongeluk een leeg bestand, dan is dat een fout en komt niet alles binnen.
const zelfNiet = 4 | 8

type windowsSchil struct {
	luik *Luik
	pad  string
	nr   uintptr
	key  int64

	mu    sync.Mutex
	loopt map[[2]int64]context.CancelCauseFunc
	bezig sync.WaitGroup
	dicht bool
}

// De functies die Windows aanroept bestaan één keer; welke map het is staat in `eigen`.
var (
	tafel   []cfTerug
	eenKeer sync.Once
	luiken  sync.Map // nummer → *windowsSchil
	nummer  atomic.Uint64
)

func terugroepen() {
	doe := func(f func(*windowsSchil, *cfVraag, unsafe.Pointer)) uintptr {
		return syscall.NewCallback(func(v *cfVraag, a unsafe.Pointer) uintptr {
			if s, ok := luiken.Load(v.eigen); ok {
				f(s.(*windowsSchil), v, a)
			}
			return 0
		})
	}
	tafel = []cfTerug{
		{0, doe(func(s *windowsSchil, v *cfVraag, a unsafe.Pointer) { s.gevraagd(v, (*cfStuk)(a)) })},
		{2, doe(func(s *windowsSchil, v *cfVraag, _ unsafe.Pointer) { s.afgebroken(v) })},
		{0xFFFFFFFF, 0},
	}
}

// KanLeeg: Windows 10 van 2017 en nieuwer.
func KanLeeg() bool { return cfConnect.Find() == nil }

// OpenLuik meldt de map aan bij Windows en gaat vragen om inhoud beantwoorden.
func OpenLuik(k Keuze, b Bord, wolk func() Wolk, nieuws func()) (*Luik, error) {
	if !KanLeeg() {
		return nil, ErrKanNietLeeg
	}
	if err := Klopt(k); err != nil {
		return nil, err
	}
	eenKeer.Do(terugroepen)
	naam, err := verkennerNaam(k)
	if err != nil {
		return nil, err
	}
	if van := wortelVan(k.Pad); van != "" && van != naam {
		return nil, ErrAnderBaas
	} else if van == "" {
		if err := zetNieuw(k); err != nil {
			return nil, err
		}
	}
	l := maakLuik(wolk, nieuws)
	s := &windowsSchil{luik: l, pad: k.Pad, loopt: map[[2]int64]context.CancelCauseFunc{}, nr: uintptr(nummer.Add(1))}
	l.s = s
	id := []byte(naam)
	reg := cfRegistratie{naam: tekst(b.Naam), versie: tekst(b.Versie), wortel: &id[0], wortelLengte: uint32(len(id)), aanbieder: aanbieder}
	reg.grootte = uint32(unsafe.Sizeof(reg))
	// Een bestand komt altijd in zijn geheel (2). Zelf leegmaken mag Windows niet: dat doen wij, na onze eigen controle.
	regels := cfRegels{vullen: 2, opsommen: 3, harde: 1}
	regels.grootte = uint32(unsafe.Sizeof(regels))
	waar := tekst(lang(k.Pad))
	err = hr(cfRegister, adres(waar), adres(&reg), adres(&regels), 1|4)
	if errors.Is(err, windows.ERROR_INVALID_PARAMETER) { // een oudere Windows 10 kent het laatste veld nog niet
		regels.grootte -= 4
		err = hr(cfRegister, adres(waar), adres(&reg), adres(&regels), 1|4)
	}
	if err != nil {
		if errors.Is(err, cloudAlBaas) || errors.Is(err, windows.ERROR_ACCESS_DENIED) {
			return nil, errors.Join(ErrAnderBaas, err)
		}
		return nil, errors.Join(ErrKanNietLeeg, err)
	}
	luiken.Store(s.nr, s)
	if err := hr(cfConnect, adres(waar), adres(&tafel[0]), s.nr, zelfNiet, adres(&s.key)); err != nil {
		luiken.Delete(s.nr)
		return nil, err
	}
	runtime.KeepAlive(id)
	if err := verkenner(k, naam, b); err != nil {
		log.Printf("Verkenner: %v", err) // dan mist alleen het menu met "ruimte vrijmaken" daar
	}
	return l, nil
}

// wortelVan zegt onder welke naam deze map, of een map erboven, al bij Windows aangemeld is.
func wortelVan(pad string) string {
	buf := make([]uint64, 1024) // CF_SYNC_ROOT_STANDARD_INFO, met achteraan de naam die de eigenaar meegaf
	var n uint32
	if hr(cfRootInfo, adres(tekst(lang(pad))), 1, adres(&buf[0]), uintptr(len(buf)*8), adres(&n)) != nil {
		return ""
	}
	b := unsafe.Slice((*byte)(unsafe.Pointer(&buf[0])), len(buf)*8)
	const lengte, naam = 1052, 1056
	k := *(*uint32)(unsafe.Pointer(&b[lengte]))
	if k == 0 || int(k) > len(b)-naam {
		return "?"
	}
	return string(b[naam : naam+k])
}

// Hier kijkt Verkenner welke mappen bij een cloud horen. Dan krijgt een bestand een teken (in de cloud, op dit apparaat) en in zijn menu
// "Altijd behouden op dit apparaat" en "Ruimte vrijmaken". Iedereen mag hier zijn eigen mappen bij zetten.
const verkennerSleutel = `SOFTWARE\Microsoft\Windows\CurrentVersion\Explorer\SyncRootManager`

func persoon() (string, error) {
	u, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil {
		return "", err
	}
	return u.User.Sid.String(), nil
}
func verkennerNaam(k Keuze) (string, error) {
	wie, err := persoon()
	return "EigenCloud!" + wie + "!" + k.ID, err
}
func verkenner(k Keuze, naam string, b Bord) error {
	wie, err := persoon()
	if err != nil {
		return err
	}
	s, _, err := registry.CreateKey(registry.LOCAL_MACHINE, verkennerSleutel+`\`+naam, registry.SET_VALUE|registry.CREATE_SUB_KEY)
	if err != nil {
		return err
	}
	defer s.Close()
	w, _, err := registry.CreateKey(s, "UserSyncRoots", registry.SET_VALUE)
	if err != nil {
		return err
	}
	defer w.Close()
	if err := errors.Join(s.SetExpandStringValue("DisplayNameResource", b.Naam), s.SetExpandStringValue("IconResource", b.Icoon), s.SetDWordValue("Flags", 34), w.SetStringValue(wie, k.Pad)); err != nil {
		return err
	}
	verkennerKijk(k.Pad)
	return nil
}
func verkennerKijk(pad string) {
	windows.NewLazySystemDLL("shell32.dll").NewProc("SHChangeNotify").Call(0x1000, 5, adres(tekst(pad)), 0) // deze map is veranderd
}

// MaakGewoon meldt de map af. Wat leeg was gaat weg van deze computer (het staat in de cloud), de rest wordt een gewoon bestand.
func MaakGewoon(k Keuze) error {
	if !KanLeeg() {
		return nil
	}
	naam, err := verkennerNaam(k)
	if err != nil {
		return err
	}
	if wortelVan(k.Pad) == naam {
		if err := zetNieuw(k); err != nil { // stopt dit halverwege, dan mag wat al weg is niet op weggooien lijken
			return err
		}
		if err := hr(cfUnregister, adres(tekst(lang(k.Pad)))); err != nil {
			return err
		}
	}
	registry.DeleteKey(registry.LOCAL_MACHINE, verkennerSleutel+`\`+naam+`\UserSyncRoots`)
	registry.DeleteKey(registry.LOCAL_MACHINE, verkennerSleutel+`\`+naam)
	verkennerKijk(k.Pad)
	return nil
}

func (s *windowsSchil) sluit() {
	s.mu.Lock()
	s.dicht = true
	for _, stop := range s.loopt {
		stop(errGestopt)
	}
	s.mu.Unlock()
	s.bezig.Wait()
	hr(cfDisconnect, uintptr(s.key))
	luiken.Delete(s.nr)
}

var errGestopt = errors.New("gestopt")

// ───────── Windows vraagt iets ─────────

func (s *windowsSchil) gevraagd(v *cfVraag, a *cfStuk) {
	var m Merk
	err := json.Unmarshal(unsafe.Slice(v.merk, v.merkLengte), &m)
	pad := windows.UTF16PtrToString(v.volume) + windows.UTF16PtrToString(v.pad)
	d := &aanWindows{doe: cfDoe{verbinding: v.verbinding, sleutel: v.sleutel, vraag: v.vraag}, grootte: m.Grootte, van: a.vanaf, tot: a.vanaf + a.lengte}
	d.doe.grootte = uint32(unsafe.Sizeof(d.doe))
	ctx, stop := context.WithCancelCause(context.Background())
	k := [2]int64{v.sleutel, v.vraag}
	s.mu.Lock()
	if s.dicht || err != nil || m.ID <= 0 {
		s.mu.Unlock()
		stop(nil)
		d.nee(statusMislukt)
		return
	}
	s.loopt[k] = stop
	s.bezig.Add(1)
	s.mu.Unlock()
	go func() { // Windows wacht niet op het einde van deze functie, wel op de inhoud
		defer s.bezig.Done()
		defer func() { s.mu.Lock(); delete(s.loopt, k); s.mu.Unlock(); stop(nil) }()
		s.lever(ctx, d, m, pad)
	}()
}
func (s *windowsSchil) afgebroken(v *cfVraag) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for k, stop := range s.loopt {
		if k[0] == v.sleutel {
			stop(errGestopt)
		}
	}
}

// lever haalt de inhoud en geeft die meteen door. Het laatste stuk houden we vast tot de vingerafdruk van het geheel klopt; tot dan staat
// het bestand voor Windows nog als leeg te boek.
func (s *windowsSchil) lever(ctx context.Context, d *aanWindows, m Merk, pad string) {
	rel, err := filepath.Rel(s.pad, pad)
	if err != nil {
		rel = filepath.Base(pad)
	}
	o, klaar := s.luik.begin(rel, m.Grootte)
	defer klaar()
	d.o, d.h = o, sha256.New()
	w := s.luik.wolk()
	if w == nil {
		d.nee(statusSlot)
		return
	}
	for keer := 0; ; keer++ {
		begin := d.van + int64(len(d.buf))
		err = w.Haal(ctx, m.ID, m.Sha, begin, d)
		if err == nil && d.van+int64(len(d.buf)) != d.grootte {
			err = io.ErrUnexpectedEOF
		}
		if d.fout != nil {
			err = d.fout
		}
		if err == nil || ctx.Err() != nil || d.fout != nil || !cloud.Tijdelijk(err) {
			break
		}
		if d.van+int64(len(d.buf)) > begin {
			keer = 0 // er kwam wel iets binnen: verder waar het ophield
		}
		if keer >= 2 {
			break
		}
		select {
		case <-ctx.Done():
		case <-time.After(time.Second << keer):
		}
	}
	if err == nil && d.heel && hex.EncodeToString(d.h.Sum(nil)) != m.Sha {
		err = errHalf
	}
	if err == nil {
		err = d.duw(true)
	}
	if err == nil {
		return
	}
	var f *cloud.Fout
	if errors.As(err, &f) && f.Code == 409 && f.Rij != nil && !f.Rij.Map && f.Rij.ID == m.ID && d.van == 0 { // in de cloud staat al een nieuwere versie: dan die
		if e := d.opnieuw(merkVan(*f.Rij), f.Rij.Gewijzigd); e == nil {
			return
		} else {
			log.Printf("nieuwere versie openen: %v", e)
		}
	}
	log.Printf("openen lukt niet: %v", err)
	s.luik.misging(m.ID, err)
	switch c := cloud.Code(err); {
	case ctx.Err() != nil:
		d.nee(statusAfgebroken)
	case c == 401 || c == 403:
		d.nee(statusSlot)
	case c == 0 && d.fout == nil && !errors.Is(err, errHalf):
		d.nee(statusGeenNet)
	default:
		d.nee(statusMislukt)
	}
	s.verdacht(d, pad)
}

// Kwam er al iets binnen en klopte het geheel niet, dan mag dat niet blijven liggen: de volgende keer beginnen we helemaal opnieuw.
func (s *windowsSchil) verdacht(d *aanWindows, pad string) {
	if d.van == 0 {
		return
	}
	for i := range 5 {
		h, err := openVoorOns(pad)
		if err == nil {
			err = hr(cfUpdate, uintptr(h), 0, 0, 0, 0, 0, 2|4, 0, 0)
			windows.CloseHandle(h)
		}
		if err == nil {
			return
		}
		time.Sleep(time.Second << i)
	}
}

// aanWindows geeft de inhoud door aan Windows, in stukken van een veelvoud van vier kilobyte.
type aanWindows struct {
	doe      cfDoe
	grootte  int64
	van, tot int64
	buf      []byte
	h        hash.Hash
	heel     bool
	o        *opening
	fout     error
}

const perStuk = 1 << 20

func (d *aanWindows) Write(b []byte) (int, error) {
	if d.van == 0 && len(d.buf) == 0 {
		d.heel = true
	}
	d.h.Write(b)
	d.buf = append(d.buf, b...)
	d.o.gedaan.Store(d.van + int64(len(d.buf)))
	if len(d.buf) >= 2*perStuk {
		if d.fout = d.duw(false); d.fout != nil {
			return 0, d.fout
		}
	}
	return len(b), nil
}
func (d *aanWindows) duw(alles bool) error {
	n := len(d.buf)
	if !alles {
		n = min(n-perStuk, n) &^ 4095
	}
	for i := 0; i < n; i += perStuk {
		k := min(perStuk, n-i)
		p := cfInhoud{inhoud: &d.buf[i], vanaf: d.van, lengte: int64(k)}
		p.grootte = uint32(unsafe.Sizeof(p))
		d.doe.soort = 0
		if err := hr(cfExecute, adres(&d.doe), adres(&p)); err != nil {
			d.buf = d.buf[i:]
			return err
		}
		d.van += int64(k)
	}
	d.buf = append(d.buf[:0], d.buf[n:]...)
	return nil
}
func (d *aanWindows) nee(status uint32) {
	p := cfInhoud{uitslag: status, vanaf: d.van, lengte: max(d.grootte, d.tot) - d.van}
	p.grootte = uint32(unsafe.Sizeof(p))
	d.doe.soort = 0
	if err := hr(cfExecute, adres(&d.doe), adres(&p)); err != nil {
		log.Printf("nee zeggen: %v", err)
	}
}
func (d *aanWindows) opnieuw(m Merk, gewijzigd int64) error {
	b, _ := json.Marshal(m)
	g := opgave(m, gewijzigd)
	p := cfOpnieuw{vlaggen: 1, opgave: &g, merk: &b[0], merkLengte: uint32(len(b))}
	p.grootte = uint32(unsafe.Sizeof(p))
	d.doe.soort = 3
	return hr(cfExecute, adres(&d.doe), adres(&p))
}

// ───────── Wij doen iets ─────────

func opgave(m Merk, gewijzigd int64) cfOpgave {
	t := windowsTijd(gewijzigd)
	return cfOpgave{gemaakt: t, gelezen: t, geschreven: t, anders: t, kenmerken: windows.FILE_ATTRIBUTE_NORMAL, grootte: m.Grootte}
}
func (s *windowsSchil) bekijk(string, *ding) {}

func openVoorOns(pad string) (windows.Handle, error) {
	h, err := windows.CreateFile(tekst(lang(pad)), windows.FILE_READ_ATTRIBUTES|windows.FILE_WRITE_ATTRIBUTES|windows.FILE_WRITE_DATA, windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE|windows.FILE_SHARE_DELETE, nil, windows.OPEN_EXISTING, windows.FILE_FLAG_BACKUP_SEMANTICS|windows.FILE_FLAG_OPEN_REPARSE_POINT, 0)
	if err != nil {
		return 0, &os.PathError{Op: "open", Path: pad, Err: err}
	}
	return h, nil
}

func (s *windowsSchil) wie(pad string) (Merk, error) {
	var m Merk
	h, err := open(pad, windows.FILE_READ_ATTRIBUTES)
	if err != nil {
		return m, &os.PathError{Op: "open", Path: pad, Err: err}
	}
	defer windows.CloseHandle(h)
	buf := make([]uint64, 600)
	var n uint32
	if err := hr(cfInfo, uintptr(h), 0, adres(&buf[0]), uintptr(len(buf)*8), adres(&n)); err != nil {
		return m, err
	}
	b := unsafe.Slice((*byte)(unsafe.Pointer(&buf[0])), len(buf)*8)
	lengte := *(*uint32)(unsafe.Pointer(&b[24]))
	if int(lengte)+28 > len(b) {
		return m, errVeranderd
	}
	err = json.Unmarshal(b[28:28+lengte], &m)
	return m, err
}

func (s *windowsSchil) maak(pad string, m Merk, gewijzigd int64) error {
	b, _ := json.Marshal(m)
	n := cfNieuw{naam: tekst(filepath.Base(pad)), opgave: opgave(m, gewijzigd), merk: &b[0], merkLengte: uint32(len(b)), vlaggen: 2}
	err := hr(cfCreate, adres(tekst(lang(filepath.Dir(pad)))), adres(&n), 1, 0, 0)
	runtime.KeepAlive(b)
	if err == nil && int32(n.uitslag) < 0 {
		err = syscall.Errno(n.uitslag & 0xFFFF)
	}
	if err != nil {
		return &os.PathError{Op: "leeg maken", Path: pad, Err: err}
	}
	return nil
}

// slot opent een bestand zo dat niemand er intussen in schrijft. Wil een ander erbij, dan gaat die voor en mislukt ons werk.
type slot uintptr

func opSlot(pad string) (slot, error) {
	var h slot
	doe := func() error { return hr(cfOpen, adres(tekst(lang(pad))), 1|2, adres(&h)) }
	err := doe()
	if errors.Is(err, windows.ERROR_CANNOT_BREAK_OPLOCK) && laatLos(pad) {
		err = doe()
	}
	if err != nil {
		return 0, &os.PathError{Op: "open", Path: pad, Err: err}
	}
	return h, nil
}

// laatLos: iets op de achtergrond van Windows houdt een bestand soms vast, en laat het pas los als iemand het gewoon opent. Het slot hierboven
// vraagt dat niet, en zou dus blijven wachten. Dit leest niets, dus er komt ook geen inhoud binnen.
func laatLos(pad string) bool {
	klaar := make(chan bool, 1)
	go func() {
		h, err := windows.CreateFile(tekst(lang(pad)), windows.GENERIC_READ, 0, nil, windows.OPEN_EXISTING, windows.FILE_FLAG_BACKUP_SEMANTICS|windows.FILE_FLAG_OPEN_REPARSE_POINT, 0)
		if err == nil {
			windows.CloseHandle(h)
		}
		klaar <- err == nil
	}()
	select {
	case goed := <-klaar:
		return goed
	case <-time.After(5 * time.Second): // wie het vasthoudt antwoordt niet; later nog eens
		return false
	}
}
func (h slot) dicht() { cfClose.Call(uintptr(h)) }
func (h slot) met(doe func(windows.Handle) error) error {
	if r, _, _ := cfReference.Call(uintptr(h)); byte(r) == 0 {
		return &os.SyscallError{Syscall: "slot", Err: windows.ERROR_SHARING_VIOLATION}
	}
	defer cfRelease.Call(uintptr(h))
	w, _, _ := cfWin32.Call(uintptr(h))
	return doe(windows.Handle(w))
}

func (s *windowsSchil) ververs(pad string, n *Knoop, m Merk, gewijzigd int64) error {
	h, err := opSlot(pad)
	if err != nil {
		return err
	}
	defer h.dicht()
	if d, err := kijk(pad); err != nil || !d.leeg || d.inode != n.inode {
		return errVeranderd
	}
	b, _ := json.Marshal(m)
	g := opgave(m, gewijzigd)
	g.kenmerken = 0 // zo laten
	doe := func() error {
		return hr(cfUpdate, uintptr(h), adres(&g), adres(&b[0]), uintptr(len(b)), 0, 0, 2|4, 0, 0)
	}
	if err = doe(); errors.Is(err, cloudVastgezet) { // altijd hier, maar nog niet binnen: dan mag de nieuwe versie er alleen op als het even niet vaststaat
		hr(cfPin, uintptr(h), uintptr(pinGeen), 0, 0)
		err = doe()
		if e := hr(cfPin, uintptr(h), uintptr(pinVast), 0, 0); err == nil {
			err = e
		}
	}
	return err
}

// vink: Windows zet er een vinkje bij. Verandert iemand de inhoud, dan haalt Windows dat er zelf weer af.
func (s *windowsSchil) vink(pad string, n *Knoop, m Merk) error {
	b, _ := json.Marshal(m)
	h, err := opSlot(pad)
	if err != nil {
		return err
	}
	defer h.dicht()
	if d, err := kijk(pad); err != nil || d.leeg != n.leeg || n.soort == bestand && (d.grootte != n.grootte || d.mtime != n.mtime) {
		return errVeranderd
	}
	if n.gemerkt {
		return hr(cfUpdate, uintptr(h), 0, adres(&b[0]), uintptr(len(b)), 0, 0, 2, 0, 0)
	}
	return hr(cfConvert, uintptr(h), adres(&b[0]), uintptr(len(b)), 1, 0, 0)
}

// leeg haalt de inhoud weg. We lezen hem eerst nog een keer helemaal: alleen als dit precies is wat in de cloud staat, mag het.
func (s *windowsSchil) leeg(ctx context.Context, pad string, n *Knoop, m Merk) error {
	h, err := opSlot(pad)
	if err != nil {
		return err
	}
	defer h.dicht()
	sha, buf := sha256.New(), make([]byte, 1<<20)
	seintje, err := windows.CreateEvent(nil, 1, 0, nil)
	if err != nil {
		return err
	}
	defer windows.CloseHandle(seintje)
	vanaf := int64(0)
	for klaar := false; !klaar; {
		if err := ctx.Err(); err != nil {
			return err
		}
		err := h.met(func(w windows.Handle) error {
			var k uint32
			o := windows.Overlapped{Offset: uint32(vanaf), OffsetHigh: uint32(vanaf >> 32), HEvent: seintje}
			err := windows.ReadFile(w, buf, &k, &o)
			if err == nil || errors.Is(err, windows.ERROR_IO_PENDING) {
				err = windows.GetOverlappedResult(w, &o, &k, true)
			}
			sha.Write(buf[:k])
			vanaf += int64(k)
			klaar = k == 0
			if errors.Is(err, windows.ERROR_HANDLE_EOF) {
				klaar, err = true, nil
			}
			return err
		})
		if err != nil {
			return &os.PathError{Op: "read", Path: pad, Err: err}
		}
	}
	if hex.EncodeToString(sha.Sum(nil)) != m.Sha {
		return errAndersDan
	}
	b, _ := json.Marshal(m)
	if n.gemerkt { // zeg de grootte erbij: schreef iemand in het bestand zelf, dan rekent Windows anders met die van daarvoor
		g := cfOpgave{grootte: vanaf}
		err = hr(cfUpdate, uintptr(h), adres(&g), adres(&b[0]), uintptr(len(b)), 0, 0, 2|4, 0, 0)
	} else {
		err = hr(cfConvert, uintptr(h), adres(&b[0]), uintptr(len(b)), 1|2, 0, 0)
	}
	if err != nil {
		return &os.PathError{Op: "leeg maken", Path: pad, Err: err}
	}
	if n.los {
		hr(cfPin, uintptr(h), uintptr(pinGeen), 0, 0) // "ruimte vrijmaken" is gedaan; anders ging het na openen meteen weer weg
	}
	return nil
}

func (s *windowsSchil) vul(ctx context.Context, pad string) error {
	h, err := openVoorOns(pad)
	if err != nil {
		return err
	}
	defer windows.CloseHandle(h)
	klaar := make(chan struct{})
	defer close(klaar)
	go func() {
		select {
		case <-klaar:
		case <-ctx.Done():
			windows.CancelIoEx(h, nil)
		}
	}()
	return hr(cfHydrate, uintptr(h), 0, ^uintptr(0), 0, 0)
}

func (s *windowsSchil) zetPin(pad string, wil pin) error {
	h, err := openVoorOns(pad)
	if err != nil {
		return err
	}
	defer windows.CloseHandle(h)
	return hr(cfPin, uintptr(h), uintptr(wil), 0, 0)
}

// waar zoekt een bestand op zijn nummer; dat blijft gelijk zolang het op dezelfde schijf staat.
func (s *windowsSchil) waar(nummer uint64) (string, Merk, bool) {
	hier, err := open(s.pad, windows.FILE_READ_ATTRIBUTES)
	if err != nil {
		return "", Merk{}, false
	}
	defer windows.CloseHandle(hier)
	wat := struct {
		grootte, soort uint32
		nummer, _      uint64
	}{grootte: 24, nummer: nummer}
	r, _, _ := openByID.Call(uintptr(hier), adres(&wat), windows.FILE_READ_ATTRIBUTES, windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE|windows.FILE_SHARE_DELETE, 0, windows.FILE_FLAG_BACKUP_SEMANTICS|windows.FILE_FLAG_OPEN_REPARSE_POINT)
	h := windows.Handle(r)
	if h == windows.InvalidHandle || h == 0 {
		return "", Merk{}, false
	}
	defer windows.CloseHandle(h)
	buf := make([]uint16, 33000)
	n, err := windows.GetFinalPathNameByHandle(h, &buf[0], uint32(len(buf)), 0)
	if err != nil || int(n) >= len(buf) {
		return "", Merk{}, false
	}
	pad := strings.TrimPrefix(windows.UTF16ToString(buf[:n]), `\\?\`)
	if strings.HasPrefix(pad, `UNC\`) {
		pad = `\\` + pad[4:]
	}
	if d, err := kijk(pad); err != nil || !d.leeg || d.inode != nummer {
		return "", Merk{}, false
	}
	m, err := s.wie(pad)
	return pad, m, err == nil
}
func (s *windowsSchil) gewoon(pad string) {
	if h, err := openVoorOns(pad); err == nil {
		hr(cfRevert, uintptr(h), 0, 0)
		windows.CloseHandle(h)
	}
}
