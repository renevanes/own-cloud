package gelijk

import (
	"fmt"
	"strings"
	"unsafe"

	"golang.org/x/sys/windows"
)

// TIJDELIJK: wie heeft dit bestand open?
func init() {
	wieHeeft = func(pad string) string {
		d := windows.NewLazySystemDLL("rstrtmgr.dll")
		var h uint32
		var sleutel [40]uint16
		if r, _, _ := d.NewProc("RmStartSession").Call(uintptr(unsafe.Pointer(&h)), 0, uintptr(unsafe.Pointer(&sleutel[0]))); r != 0 {
			return fmt.Sprint("start ", r)
		}
		defer d.NewProc("RmEndSession").Call(uintptr(h))
		p := tekst(pad)
		if r, _, _ := d.NewProc("RmRegisterResources").Call(uintptr(h), 1, uintptr(unsafe.Pointer(&p)), 0, 0, 0, 0); r != 0 {
			return fmt.Sprint("register ", r)
		}
		var nodig, reden uint32
		n := uint32(10)
		var l [10][668]byte
		r, _, _ := d.NewProc("RmGetList").Call(uintptr(h), uintptr(unsafe.Pointer(&nodig)), uintptr(unsafe.Pointer(&n)), uintptr(unsafe.Pointer(&l[0])), uintptr(unsafe.Pointer(&reden)))
		uit := []string{fmt.Sprintf("lijst %d (%d):", r, n)}
		for i := range n {
			b := l[i]
			uit = append(uit, fmt.Sprintf("%d %s", *(*uint32)(unsafe.Pointer(&b[0])), windows.UTF16ToString(unsafe.Slice((*uint16)(unsafe.Pointer(&b[12])), 256))))
		}
		x, err := windows.CreateFile(tekst(lang(pad)), windows.GENERIC_READ, 0, nil, windows.OPEN_EXISTING, windows.FILE_FLAG_OPEN_REPARSE_POINT, 0)
		if err == nil {
			windows.CloseHandle(x)
		}
		return strings.Join(append(uit, fmt.Sprintf("alleen: %v; ik ben %d", err, windows.GetCurrentProcessId())), " | ")
	}
}
