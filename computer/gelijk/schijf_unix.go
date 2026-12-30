//go:build !windows

package gelijk

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"syscall"

	"golang.org/x/sys/unix"
)

func inodeVan(i fs.FileInfo) uint64 {
	if s, ok := i.Sys().(*syscall.Stat_t); ok {
		return uint64(s.Ino)
	}
	return 0
}

func dingVan(naam string, i fs.FileInfo) ding {
	d := ding{naam: naam, soort: ander, inode: inodeVan(i), mtime: i.ModTime().UnixNano()}
	if i.IsDir() {
		d.soort = mapje
	} else if i.Mode().IsRegular() {
		d.soort, d.grootte = bestand, i.Size()
	}
	return d
}

// kijk zegt wat er nu op een plek staat. Bij een koppeling: de koppeling zelf.
func kijk(pad string) (ding, error) {
	i, err := os.Lstat(pad)
	if err != nil {
		return ding{}, err
	}
	return dingVan(filepath.Base(pad), i), nil
}

func leesMap(pad string) ([]ding, error) {
	l, err := os.ReadDir(pad)
	if err != nil {
		return nil, err
	}
	uit := make([]ding, 0, len(l))
	for _, e := range l {
		i, err := e.Info()
		if errors.Is(err, fs.ErrNotExist) {
			continue // net weg
		}
		if err != nil {
			return nil, err
		}
		uit = append(uit, dingVan(e.Name(), i))
	}
	return uit, nil
}

// verplaats zet iets op een andere plek, maar nooit over iets heen.
func verplaats(van, naar string) error {
	err := verplaatsVrij(van, naar)
	if errors.Is(err, unix.ENOSYS) || errors.Is(err, unix.EINVAL) || errors.Is(err, unix.ENOTSUP) {
		if _, e := os.Lstat(naar); e == nil {
			return fs.ErrExist
		} else if !errors.Is(e, fs.ErrNotExist) {
			return e
		}
		return os.Rename(van, naar)
	}
	if err != nil {
		return &os.LinkError{Op: "rename", Old: van, New: naar, Err: err}
	}
	return nil
}
func vervang(van, naar string) error { return os.Rename(van, naar) }
func verberg(string)                 {}

func vrij(pad string) (uint64, bool) {
	var s unix.Statfs_t
	if unix.Statfs(pad, &s) != nil {
		return 0, false
	}
	return uint64(s.Bavail) * uint64(s.Bsize), true
}
func bezet(error) bool       { return false }
func schijfVol(e error) bool { return errors.Is(e, syscall.ENOSPC) || errors.Is(e, syscall.EDQUOT) }

func openLees(pad string) (*os.File, error) { return os.Open(pad) }
