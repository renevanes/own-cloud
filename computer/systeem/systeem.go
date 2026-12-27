// Package systeem is alles wat op Windows, een Mac en Linux anders gaat.
package systeem

import (
	"os"
	"path/filepath"
	"strings"
	"time"
	"unicode"
)

// Naam zoals het programma overal heet.
const Naam = "Eigen Cloud"

// Gegevens is de map waar het programma onthoudt wat het moet weten. Eén map per persoon op deze computer.
func Gegevens() (string, error) {
	if d := os.Getenv("EIGEN_CLOUD_GEGEVENS"); d != "" { // voor tests
		return d, os.MkdirAll(d, 0o700)
	}
	d, err := gegevens()
	if err != nil {
		return "", err
	}
	return d, os.MkdirAll(d, 0o700)
}

// Thuis is waar de map Eigen Cloud komt te staan.
func Thuis() string {
	if d := os.Getenv("EIGEN_CLOUD_THUIS"); d != "" {
		return d
	}
	d, err := os.UserHomeDir()
	if err != nil {
		return "."
	}
	return d
}

// Computer is de naam van deze computer, zoals iemand hem herkent.
func Computer() string {
	n := computernaam()
	if n == "" {
		n, _ = os.Hostname()
	}
	n = strings.TrimSuffix(strings.TrimSuffix(n, ".local"), ".lan")
	n = strings.TrimSpace(strings.Map(func(r rune) rune {
		if unicode.IsPrint(r) {
			return r
		}
		return ' '
	}, n))
	if r := []rune(n); len(r) > 60 {
		n = string(r[:60])
	}
	if n == "" {
		return "Computer"
	}
	return n
}

// Engels: de taal van deze computer is geen Nederlands.
func Engels() bool {
	t := strings.ToLower(taal())
	return t != "" && t != "c" && t != "posix" && !strings.HasPrefix(t, "c.") && !strings.HasPrefix(t, "nl")
}

// Schrijf zet een bestand in één keer neer: na een stroomstoring staat het oude er nog, of het nieuwe.
func Schrijf(pad string, b []byte, rechten os.FileMode) error {
	f, err := os.CreateTemp(filepath.Dir(pad), ".nieuw-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	_, err = f.Write(b)
	if err == nil {
		err = f.Chmod(rechten)
	}
	if err == nil {
		err = f.Sync()
	}
	if e := f.Close(); err == nil {
		err = e
	}
	if err != nil {
		return err
	}
	return os.Rename(f.Name(), pad)
}

// Alleen zorgt dat het programma maar één keer draait: twee tegelijk zouden door elkaars administratie heen schrijven. Het systeem haalt
// het slot weg als het programma stopt, ook na een storing. Een vorige versie mag nog even afronden.
func Alleen(geduld time.Duration) bool {
	d, err := Gegevens()
	if err != nil {
		return false
	}
	f, err := os.OpenFile(filepath.Join(d, "slot"), os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return false
	}
	for eind := time.Now().Add(geduld); ; time.Sleep(100 * time.Millisecond) {
		if opSlot(f) {
			slot = f // open houden tot het programma stopt
			return true
		}
		if time.Now().After(eind) {
			f.Close()
			return false
		}
	}
}

var slot *os.File
