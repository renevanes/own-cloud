package systeem

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"unicode/utf16"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

// Soort is de naam die de cloud kent.
const Soort = "windows"

func gegevens() (string, error) {
	d, err := windows.KnownFolderPath(windows.FOLDERID_LocalAppData, 0)
	return filepath.Join(d, Naam), err
}
func computernaam() string { return "" }
func taal() string {
	l, err := windows.GetUserPreferredUILanguages(windows.MUI_LANGUAGE_NAME)
	if err != nil || len(l) == 0 {
		return ""
	}
	return l[0]
}

func OpenAdres(url string) error { return open(url) }
func OpenMap(pad string) error   { return open(pad) }
func open(wat string) error {
	w, err := windows.UTF16PtrFromString(wat)
	if err != nil {
		return err
	}
	return windows.ShellExecute(0, windows.StringToUTF16Ptr("open"), w, nil, nil, windows.SW_SHOWNORMAL)
}

// Versleutel: alleen deze persoon op deze computer kan het weer lezen (DPAPI van Windows).
func Versleutel(b []byte) ([]byte, error) {
	var uit windows.DataBlob
	if err := windows.CryptProtectData(blob(b), nil, nil, 0, nil, windows.CRYPTPROTECT_UI_FORBIDDEN, &uit); err != nil {
		return nil, err
	}
	return neem(uit), nil
}
func Ontsleutel(b []byte) ([]byte, error) {
	var uit windows.DataBlob
	if err := windows.CryptUnprotectData(blob(b), nil, nil, 0, nil, windows.CRYPTPROTECT_UI_FORBIDDEN, &uit); err != nil {
		return nil, err
	}
	return neem(uit), nil
}
func blob(b []byte) *windows.DataBlob {
	if len(b) == 0 {
		return &windows.DataBlob{}
	}
	return &windows.DataBlob{Size: uint32(len(b)), Data: &b[0]}
}
func neem(d windows.DataBlob) []byte {
	defer windows.LocalFree(windows.Handle(unsafe.Pointer(d.Data)))
	return append([]byte(nil), unsafe.Slice(d.Data, d.Size)...)
}

const (
	runSleutel = `Software\Microsoft\Windows\CurrentVersion\Run`
	wegSleutel = `Software\Microsoft\Windows\CurrentVersion\Uninstall\EigenCloud`
)

// Meestarten zet het programma aan als iemand inlogt, of juist niet.
func Meestarten(aan bool, programma string) error {
	k, _, err := registry.CreateKey(registry.CURRENT_USER, runSleutel, registry.SET_VALUE)
	if err != nil {
		return err
	}
	defer k.Close()
	if !aan {
		if err := k.DeleteValue(Naam); err != nil && !errors.Is(err, registry.ErrNotExist) {
			return err
		}
		return nil
	}
	return k.SetStringValue(Naam, `"`+programma+`" --stil`)
}

func thuisPad() (string, error) {
	d, err := windows.KnownFolderPath(windows.FOLDERID_LocalAppData, 0)
	return filepath.Join(d, "Programs", Naam, Naam+".exe"), err
}

// Plek waar het geïnstalleerde programma staat.
func Plek() string { d, _ := thuisPad(); return d }
func menuPad() (string, error) {
	d, err := windows.KnownFolderPath(windows.FOLDERID_Programs, 0)
	return filepath.Join(d, Naam+".lnk"), err
}

// Installeer zet het programma op zijn vaste plek, in het startmenu en in de lijst met programma's. Waar = het staat er nu; start dat.
// Dat kan zonder beheerder: alles staat bij deze persoon.
func Installeer(programma string, nogEens bool) (bool, error) {
	doel, err := thuisPad()
	if err != nil {
		return false, err
	}
	if strings.EqualFold(programma, doel) {
		if nogEens {
			return false, schrijfIn(doel)
		}
		return false, nil
	}
	b, err := os.ReadFile(programma)
	if err != nil {
		return false, err
	}
	if err := os.MkdirAll(filepath.Dir(doel), 0o755); err != nil {
		return false, err
	}
	// Een programma dat draait laat zich niet overschrijven, wel hernoemen.
	oud := doel + ".oud"
	os.Remove(oud)
	os.Rename(doel, oud)
	if err := Schrijf(doel, b, 0o755); err != nil {
		os.Rename(oud, doel)
		return false, err
	}
	os.Remove(oud)
	return true, schrijfIn(doel)
}

// Versie komt uit het programma zelf (main).
var Versie = "0"

func schrijfIn(doel string) error {
	k, _, err := registry.CreateKey(registry.CURRENT_USER, wegSleutel, registry.SET_VALUE)
	if err != nil {
		return err
	}
	defer k.Close()
	for n, w := range map[string]string{"DisplayName": Naam, "DisplayIcon": doel, "DisplayVersion": Versie, "Publisher": Naam, "InstallLocation": filepath.Dir(doel), "UninstallString": `"` + doel + `" --verwijder`, "QuietUninstallString": `"` + doel + `" --verwijder --stil`} {
		if err := k.SetStringValue(n, w); err != nil {
			return err
		}
	}
	for _, n := range []string{"NoModify", "NoRepair"} {
		if err := k.SetDWordValue(n, 1); err != nil {
			return err
		}
	}
	menu, err := menuPad()
	if err != nil {
		return err
	}
	return koppeling(menu, doel)
}

// Verwijder haalt weg wat Installeer en Meestarten maakten. De bestanden van iemand zelf blijven staan.
func Verwijder() error {
	Meestarten(false, "")
	registry.DeleteKey(registry.CURRENT_USER, wegSleutel)
	if m, err := menuPad(); err == nil {
		os.Remove(m)
	}
	doel, err := thuisPad()
	if err != nil {
		return err
	}
	// Een programma kan zichzelf niet weggooien terwijl het draait; Windows doet het even later.
	c := exec.Command(filepath.Join(os.Getenv("SystemRoot"), "System32", "cmd.exe"))
	c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: windows.CREATE_NO_WINDOW, CmdLine: `cmd.exe /d /c ping -n 4 127.0.0.1 >nul & rmdir /s /q "` + filepath.Dir(doel) + `"`}
	c.Dir = os.TempDir()
	return c.Start()
}

func venster(titel, tekst string, soort uint32) int32 {
	t, _ := windows.UTF16PtrFromString(titel)
	s, _ := windows.UTF16PtrFromString(tekst)
	r, _ := windows.MessageBox(0, s, t, soort|windows.MB_SETFOREGROUND)
	return r
}
func Vraag(titel, tekst string) bool {
	return venster(titel, tekst, windows.MB_OKCANCEL|windows.MB_ICONQUESTION) == 1
}
func Zeg(titel, tekst string) { venster(titel, tekst, windows.MB_OK|windows.MB_ICONINFORMATION) }

// koppeling maakt een snelkoppeling in het startmenu, met het onderdeel van Windows dat daarvoor is.
func koppeling(pad, doel string) error {
	var (
		clsid   = windows.GUID{Data1: 0x00021401, Data4: [8]byte{0xC0, 0, 0, 0, 0, 0, 0, 0x46}}
		iidLink = windows.GUID{Data1: 0x000214F9, Data4: [8]byte{0xC0, 0, 0, 0, 0, 0, 0, 0x46}}
		iidFile = windows.GUID{Data1: 0x0000010b, Data4: [8]byte{0xC0, 0, 0, 0, 0, 0, 0, 0x46}}
		maak    = windows.NewLazySystemDLL("ole32.dll").NewProc("CoCreateInstance")
	)
	fout := func(r uintptr) error {
		if int32(r) < 0 {
			return syscall.Errno(r)
		}
		return nil
	}
	klaar := make(chan error, 1)
	go func() { // een eigen draad: wat we hier aanzetten hoort bij de draad
		runtime.LockOSThread()
		defer runtime.UnlockOSThread()
		klaar <- func() error {
			if err := windows.CoInitializeEx(0, windows.COINIT_APARTMENTTHREADED); err == nil {
				defer windows.CoUninitialize()
			}
			type tafel struct{ f *[24]uintptr }
			var link, bestand *tafel
			if r, _, _ := maak.Call(uintptr(unsafe.Pointer(&clsid)), 0, 1, uintptr(unsafe.Pointer(&iidLink)), uintptr(unsafe.Pointer(&link))); fout(r) != nil {
				return fout(r)
			}
			roep := func(t *tafel, n int, a ...uintptr) error {
				r, _, _ := syscall.SyscallN(t.f[n], append([]uintptr{uintptr(unsafe.Pointer(t))}, a...)...)
				return fout(r)
			}
			defer roep(link, 2)
			d, err := windows.UTF16PtrFromString(doel)
			if err != nil {
				return err
			}
			if err := roep(link, 20, uintptr(unsafe.Pointer(d))); err != nil { // SetPath
				return err
			}
			w, _ := windows.UTF16PtrFromString(filepath.Dir(doel))
			roep(link, 9, uintptr(unsafe.Pointer(w))) // SetWorkingDirectory
			if err := roep(link, 0, uintptr(unsafe.Pointer(&iidFile)), uintptr(unsafe.Pointer(&bestand))); err != nil {
				return err
			}
			defer roep(bestand, 2)
			p, err := windows.UTF16PtrFromString(pad)
			if err != nil {
				return err
			}
			return roep(bestand, 6, uintptr(unsafe.Pointer(p)), 1) // Save
		}()
	}()
	return <-klaar
}

// Volg zegt dat er iets veranderde in een map of ergens daaronder.
func Volg(ctx context.Context, pad, zonder string, seintje func()) error {
	w, err := windows.UTF16PtrFromString(pad)
	if err != nil {
		return err
	}
	h, err := windows.CreateFile(w, windows.FILE_LIST_DIRECTORY, windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE|windows.FILE_SHARE_DELETE, nil, windows.OPEN_EXISTING, windows.FILE_FLAG_BACKUP_SEMANTICS|windows.FILE_FLAG_OVERLAPPED, 0)
	if err != nil {
		return err
	}
	defer windows.CloseHandle(h)
	klaar, err := windows.CreateEvent(nil, 1, 0, nil)
	if err != nil {
		return err
	}
	defer windows.CloseHandle(klaar)
	stop, err := windows.CreateEvent(nil, 1, 0, nil)
	if err != nil {
		return err
	}
	defer windows.CloseHandle(stop)
	uit := context.AfterFunc(ctx, func() { windows.SetEvent(stop) })
	defer uit()
	buf := make([]uint32, 16<<10)
	// De kenmerken horen erbij: daar staat in of iemand in Verkenner "Altijd behouden op dit apparaat" of "Ruimte vrijmaken" koos.
	const wat = windows.FILE_NOTIFY_CHANGE_FILE_NAME | windows.FILE_NOTIFY_CHANGE_DIR_NAME | windows.FILE_NOTIFY_CHANGE_SIZE | windows.FILE_NOTIFY_CHANGE_LAST_WRITE | windows.FILE_NOTIFY_CHANGE_ATTRIBUTES
	for {
		o := windows.Overlapped{HEvent: klaar}
		windows.ResetEvent(klaar)
		if err := windows.ReadDirectoryChanges(h, (*byte)(unsafe.Pointer(&buf[0])), uint32(len(buf)*4), true, wat, nil, &o, 0); err != nil {
			return err
		}
		welke, err := windows.WaitForMultipleObjects([]windows.Handle{klaar, stop}, false, windows.INFINITE)
		if err != nil || welke != windows.WAIT_OBJECT_0 {
			windows.CancelIoEx(h, &o)
			var n uint32
			windows.GetOverlappedResult(h, &o, &n, true)
			return err
		}
		var n uint32
		if err := windows.GetOverlappedResult(h, &o, &n, false); err != nil && !errors.Is(err, windows.ERROR_NOTIFY_ENUM_DIR) {
			return err
		}
		if n == 0 || anders(buf, zonder) { // 0: te veel tegelijk om op te sommen
			seintje()
		}
	}
}
func anders(buf []uint32, zonder string) bool {
	for i := 0; ; {
		volgende, lengte := buf[i], buf[i+2]
		naam := string(utf16.Decode(unsafe.Slice((*uint16)(unsafe.Pointer(&buf[i+3])), lengte/2)))
		if naam != zonder && !strings.HasPrefix(naam, zonder+`\`) {
			return true
		}
		if volgende == 0 {
			return false
		}
		i += int(volgende / 4)
	}
}

func KanIcoon() bool { return true }
