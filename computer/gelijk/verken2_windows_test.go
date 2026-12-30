package gelijk

import (
	"os"
	"path/filepath"
	"testing"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

// PROEF: wat Verkenner laat zien.
func TestBeeld(t *testing.T) {
	thuis, _ := os.UserHomeDir()
	wortel := filepath.Join(thuis, "Eigen Cloud")
	os.MkdirAll(wortel, 0o755)
	u, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil {
		t.Fatal(err)
	}
	id := "Eigen Cloud!" + u.User.Sid.String() + "!proef"
	c := nieuweNep()
	c.mis = func(wat string) (error, error) { t.Log("cloud:", wat, time.Now().Format("05.000")); return nil, nil }
	if os.Getenv("ZONDER") != "" {
		zonderVerhuis = 9 // sluiten; daar doen we niets mee
	}
	l, err := OpenLuik(Keuze{ID: id, Pad: wortel}, "1.0", func() Wolk { return c }, func() {})
	if err != nil {
		t.Fatal(err)
	}
	k, _, err := registry.CreateKey(registry.LOCAL_MACHINE, `SOFTWARE\Microsoft\Windows\CurrentVersion\Explorer\SyncRootManager\`+id, registry.WRITE)
	t.Log("sleutel", err)
	if err == nil {
		t.Log(k.SetExpandStringValue("DisplayNameResource", "Eigen Cloud"), k.SetExpandStringValue("IconResource", `%SystemRoot%\system32\imageres.dll,-1043`), k.SetDWordValue("Flags", 34))
		s, _, err := registry.CreateKey(k, "UserSyncRoots", registry.WRITE)
		t.Log(err, s.SetStringValue(u.User.Sid.String(), wortel))
		k.Close()
		s.Close()
	}
	windows.NewLazySystemDLL("shell32.dll").NewProc("SHChangeNotify").Call(0x1000, 5, uintptr(unsafe.Pointer(tekst(wortel))), 0)
	for _, n := range []string{"Vakantie.mp4", "Offerte.docx", "Foto's/zee.jpg", "Foto's/strand.jpg", "Hier/open.txt", "open.txt", "vast.txt", "weg.bin", "weg2.bin", "WegMap/een.txt", "WegMap/twee.txt", "Uit/een.txt", "Uit/diep/twee.txt", "uit.txt", "uit2.txt"} {
		id := c.schrijf(n, "inhoud van "+n)
		pad := filepath.Join(wortel, filepath.FromSlash(n))
		os.MkdirAll(filepath.Dir(pad), 0o755)
		t.Log(n, l.s.maak(pad, merkVan(c.rijen[id]), c.rijen[id].Gewijzigd))
	}
	t.Log(l.s.vul(t.Context(), filepath.Join(wortel, "open.txt")), l.s.zetPin(filepath.Join(wortel, "vast.txt"), pinVast), l.s.vul(t.Context(), filepath.Join(wortel, "vast.txt")))
	os.WriteFile(filepath.Join(wortel, "gewoon.txt"), []byte("gewoon"), 0o644)
	for i := 0; i < 100; i++ {
		if _, err := os.Stat(filepath.Join(thuis, "klaar")); err == nil {
			break
		}
		time.Sleep(time.Second)
	}
	for _, m := range []string{wortel, `C:\buiten`, `C:\$Recycle.Bin`} {
		filepath.WalkDir(m, func(pad string, _ os.DirEntry, _ error) error {
			d, _ := kijk(pad)
			if d.soort == bestand {
				t.Logf("%s %d %+v", pad, d.inode, d.cloudstand)
			}
			return nil
		})
	}
	l.Sluit()
}
