package gelijk

import (
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"syscall"
	"testing"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

// PROEF: waarom duurt eruit halen zo lang?
func TestVerkenDuur(t *testing.T) {
	log.SetFlags(log.Lmicroseconds)
	eenKeer.Do(terugroepen)
	basis := slices.Clone(tafel)
	meld := func(soort uint32, ja uint32) cfTerug {
		return cfTerug{soort, syscall.NewCallback(func(v *cfVraag, a unsafe.Pointer) uintptr {
			log.Printf("   terug %d %s", soort, windows.UTF16PtrToString(v.pad))
			if ja != 0 {
				doe := cfDoe{soort: ja, verbinding: v.verbinding, sleutel: v.sleutel, vraag: v.vraag}
				doe.grootte = uint32(unsafe.Sizeof(doe))
				p := struct{ grootte, _, vlaggen, uitslag uint32 }{grootte: 16}
				if err := hr(cfExecute, adres(&doe), adres(&p)); err != nil {
					log.Printf("   ja: %v", err)
				}
			}
			return 0
		})}
	}
	for naam, bij := range map[string][]cfTerug{"zonder": nil, "verhuis": {meld(11, 7), meld(12, 0)}, "alles": {meld(3, 5), meld(5, 0), meld(6, 0), meld(9, 6), meld(10, 0), meld(11, 7), meld(12, 0)}} {
		t.Run(naam, func(t *testing.T) {
			tafel = slices.Concat(basis[:2], bij, basis[2:])
			x := nieuweProef(t)
			x.c.mis = func(wat string) (error, error) { log.Print("   cloud ", wat); return nil, nil }
			for _, n := range []string{"a.txt", "Map/a.txt", "b.txt", "c.txt", "d.txt", "e.txt", "f.txt"} {
				x.c.schrijf(n, "inhoud van "+n)
			}
			x.maakLicht()
			x.gelijk()
			buiten := t.TempDir()
			uit := func(wat string, a ...string) {
				toen := time.Now()
				c := exec.Command(a[0], a[1:]...)
				b, err := c.CombinedOutput()
				log.Printf("%-8s %-30s %6d ms %v %s", naam, wat, time.Since(toen).Milliseconds(), err, b)
			}
			uit("niets", "cmd", "/c", "echo")
			uit("cmd move bestand", "cmd", "/c", "move", x.naar("a.txt"), buiten)
			uit("cmd move map", "cmd", "/c", "move", x.naar("Map"), buiten)
			uit("cmd del", "cmd", "/c", "del", x.naar("b.txt"))
			uit("ps niets", "powershell", "-NoProfile", "-Command", "1")
			uit("ps move", "powershell", "-NoProfile", "-Command", "Move-Item '"+x.naar("c.txt")+"' '"+buiten+"'")
			uit("ps laden", "powershell", "-NoProfile", "-Command", "Add-Type -AssemblyName Microsoft.VisualBasic")
			uit("ps bak", "powershell", "-NoProfile", "-Command", "Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile('"+x.naar("d.txt")+"', 'OnlyErrorDialogs', 'SendToRecycleBin')")
			toen := time.Now()
			log.Print("wijzelf ", os.Rename(x.naar("e.txt"), filepath.Join(buiten, "e.txt")), time.Since(toen))
			x.gelijk()
		})
	}
	tafel = basis
}
