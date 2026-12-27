package gelijk

import (
	"errors"
	"io/fs"
	"os"
	"strings"
	"unsafe"

	"golang.org/x/sys/windows"
)

// Os.Lstat geeft geen nummer van het bestand; leesMap wel, inodeVanPad haalt het los op.
func inodeVan(fs.FileInfo) uint64 { return 0 }
func inodeVanPad(pad string) uint64 {
	h, err := open(pad)
	if err != nil {
		return 0
	}
	defer windows.CloseHandle(h)
	var i windows.ByHandleFileInformation
	if windows.GetFileInformationByHandle(h, &i) != nil {
		return 0
	}
	return uint64(i.FileIndexHigh)<<32 | uint64(i.FileIndexLow)
}

func lang(pad string) string {
	if len(pad) < 240 || strings.HasPrefix(pad, `\\?\`) {
		return pad
	}
	if strings.HasPrefix(pad, `\\`) {
		return `\\?\UNC\` + pad[2:]
	}
	return `\\?\` + pad
}
func open(pad string) (windows.Handle, error) {
	w, err := windows.UTF16PtrFromString(lang(pad))
	if err != nil {
		return 0, err
	}
	return windows.CreateFile(w, windows.FILE_LIST_DIRECTORY, windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE|windows.FILE_SHARE_DELETE, nil, windows.OPEN_EXISTING, windows.FILE_FLAG_BACKUP_SEMANTICS|windows.FILE_FLAG_OPEN_REPARSE_POINT, 0)
}

// FILE_ID_BOTH_DIR_INFO: alles over een hele map in één vraag, ook het nummer van elk bestand.
type mapInfo struct {
	Volgende, Index                      uint32
	Gemaakt, Gelezen, Geschreven, Anders windows.Filetime
	Einde, Ruimte                        int64
	Kenmerken, NaamLengte, Ea            uint32
	KortLengte                           uint8
	_                                    uint8
	Kort                                 [12]uint16
	ID                                   uint64
	Naam                                 [1]uint16
}

func leesMap(pad string) ([]ding, error) {
	h, err := open(pad)
	if err != nil {
		return nil, &os.PathError{Op: "open", Path: pad, Err: err}
	}
	defer windows.CloseHandle(h)
	buf := make([]uint64, 8<<10) // uint64: de velden moeten op een veelvoud van acht beginnen
	var uit []ding
	for klasse := uint32(windows.FileIdBothDirectoryRestartInfo); ; klasse = windows.FileIdBothDirectoryInfo {
		err := windows.GetFileInformationByHandleEx(h, klasse, (*byte)(unsafe.Pointer(&buf[0])), uint32(len(buf)*8))
		if errors.Is(err, windows.ERROR_NO_MORE_FILES) {
			return uit, nil
		}
		if err != nil {
			return nil, &os.PathError{Op: "readdir", Path: pad, Err: err}
		}
		for p := unsafe.Pointer(&buf[0]); ; {
			i := (*mapInfo)(p)
			naam := windows.UTF16ToString(unsafe.Slice(&i.Naam[0], i.NaamLengte/2))
			if naam != "." && naam != ".." {
				d := ding{naam: naam, soort: bestand, grootte: i.Einde, mtime: i.Geschreven.Nanoseconds(), inode: i.ID}
				switch {
				case i.Kenmerken&windows.FILE_ATTRIBUTE_REPARSE_POINT != 0 && (i.Ea&0x20000000 != 0 || i.Ea == windows.IO_REPARSE_TAG_MOUNT_POINT):
					d.soort, d.grootte = ander, 0 // een koppeling naar een andere plek
				case i.Kenmerken&windows.FILE_ATTRIBUTE_DIRECTORY != 0:
					d.soort, d.grootte = mapje, 0
				}
				uit = append(uit, d)
			}
			if i.Volgende == 0 {
				break
			}
			p = unsafe.Add(p, i.Volgende)
		}
	}
}

func verplaats(van, naar string) error { return schuif(van, naar, 0) }
func vervang(van, naar string) error {
	return schuif(van, naar, windows.MOVEFILE_REPLACE_EXISTING)
}
func schuif(van, naar string, hoe uint32) error {
	v, err := windows.UTF16PtrFromString(lang(van))
	if err != nil {
		return err
	}
	n, err := windows.UTF16PtrFromString(lang(naar))
	if err != nil {
		return err
	}
	if err := windows.MoveFileEx(v, n, hoe|windows.MOVEFILE_WRITE_THROUGH); err != nil {
		return &os.LinkError{Op: "rename", Old: van, New: naar, Err: err}
	}
	return nil
}
func verberg(pad string) {
	if w, err := windows.UTF16PtrFromString(lang(pad)); err == nil {
		windows.SetFileAttributes(w, windows.FILE_ATTRIBUTE_HIDDEN|windows.FILE_ATTRIBUTE_DIRECTORY)
	}
}
func vrij(pad string) (uint64, bool) {
	w, err := windows.UTF16PtrFromString(lang(pad))
	if err != nil {
		return 0, false
	}
	var n uint64
	return n, windows.GetDiskFreeSpaceEx(w, &n, nil, nil) == nil
}

// bezet: een ander programma heeft het open. Even later lukt het wel.
func bezet(err error) bool {
	return errors.Is(err, windows.ERROR_SHARING_VIOLATION) || errors.Is(err, windows.ERROR_LOCK_VIOLATION) || errors.Is(err, windows.ERROR_ACCESS_DENIED) || errors.Is(err, windows.ERROR_USER_MAPPED_FILE)
}
func schijfVol(err error) bool {
	return errors.Is(err, windows.ERROR_DISK_FULL) || errors.Is(err, windows.ERROR_HANDLE_DISK_FULL)
}

// openLees leest een bestand zonder iemand in de weg te zitten: hernoemen en weggooien blijft gewoon kunnen.
func openLees(pad string) (*os.File, error) {
	w, err := windows.UTF16PtrFromString(lang(pad))
	if err != nil {
		return nil, err
	}
	h, err := windows.CreateFile(w, windows.GENERIC_READ, windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE|windows.FILE_SHARE_DELETE, nil, windows.OPEN_EXISTING, windows.FILE_ATTRIBUTE_NORMAL, 0)
	if err != nil {
		return nil, &os.PathError{Op: "open", Path: pad, Err: err}
	}
	return os.NewFile(uintptr(h), pad), nil
}
