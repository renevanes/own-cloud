package systeem

import (
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"unsafe"

	"github.com/godbus/dbus/v5"
	"golang.org/x/sys/unix"
)

// Soort is de naam die de cloud kent.
const Soort = "linux"

func gegevens() (string, error) {
	if d := os.Getenv("XDG_DATA_HOME"); filepath.IsAbs(d) {
		return filepath.Join(d, "eigen-cloud"), nil
	}
	d, err := os.UserHomeDir()
	return filepath.Join(d, ".local", "share", "eigen-cloud"), err
}
func computernaam() string {
	b, _ := os.ReadFile("/etc/machine-info")
	for _, r := range strings.Split(string(b), "\n") {
		if v, ok := strings.CutPrefix(r, "PRETTY_HOSTNAME="); ok {
			return strings.Trim(v, `"'`)
		}
	}
	return ""
}
func taal() string {
	for _, n := range []string{"LC_ALL", "LC_MESSAGES", "LANG"} {
		if v := os.Getenv(n); v != "" {
			return v
		}
	}
	return ""
}

func OpenAdres(url string) error { return los(exec.Command("xdg-open", url)) }
func OpenMap(pad string) error   { return los(exec.Command("xdg-open", pad)) }
func los(c *exec.Cmd) error {
	if err := c.Start(); err != nil {
		return err
	}
	go c.Wait()
	return nil
}

// De sleutel staat in een bestand dat alleen deze persoon kan lezen, zoals ssh en git dat ook doen.
func Versleutel(b []byte) ([]byte, error) { return b, nil }
func Ontsleutel(b []byte) ([]byte, error) { return b, nil }

func meestartPad() (string, error) {
	d, err := os.UserConfigDir()
	return filepath.Join(d, "autostart", "eigen-cloud-computer.desktop"), err
}

// Meestarten zet het programma aan als iemand inlogt, of juist niet.
func Meestarten(aan bool, programma string) error {
	pad, err := meestartPad()
	if err != nil {
		return err
	}
	if !aan {
		if err := os.Remove(pad); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return err
		}
		return nil
	}
	if err := os.MkdirAll(filepath.Dir(pad), 0o755); err != nil {
		return err
	}
	// Is het programma weggehaald, dan slaat het systeem deze regel over (TryExec).
	q := strings.NewReplacer(`\`, `\\`, `"`, `\"`, "`", "\\`", "$", `\$`, "%", "%%").Replace(programma)
	return Schrijf(pad, fmt.Appendf(nil, "[Desktop Entry]\nType=Application\nName=%s\nTryExec=%s\nExec=\"%s\" --stil\nIcon=eigen-cloud\nX-GNOME-Autostart-enabled=true\nNoDisplay=true\n", Naam, strings.ReplaceAll(programma, `\`, `\\`), q), 0o644)
}

// Volg zegt dat er iets veranderde in een map of ergens daaronder. Wat er veranderde maakt niet uit: we kijken toch zelf.
func Volg(ctx context.Context, pad, zonder string, seintje func()) error {
	fd, err := unix.InotifyInit1(unix.IN_CLOEXEC | unix.IN_NONBLOCK)
	if err != nil {
		return err
	}
	f := os.NewFile(uintptr(fd), "inotify") // nonblock: Close onderbreekt Read
	mappen := map[int32]string{}
	const wat = unix.IN_CREATE | unix.IN_DELETE | unix.IN_CLOSE_WRITE | unix.IN_MOVED_FROM | unix.IN_MOVED_TO | unix.IN_ATTRIB | unix.IN_ONLYDIR | unix.IN_DONT_FOLLOW | unix.IN_EXCL_UNLINK
	var erbij func(string) error
	erbij = func(d string) error {
		w, err := unix.InotifyAddWatch(fd, d, wat)
		if err != nil {
			if errors.Is(err, unix.ENOENT) || errors.Is(err, unix.ENOTDIR) || errors.Is(err, unix.EACCES) {
				return nil
			}
			return err
		}
		mappen[int32(w)] = d
		l, _ := os.ReadDir(d)
		for _, e := range l {
			if e.IsDir() && e.Name() != zonder {
				if err := erbij(filepath.Join(d, e.Name())); err != nil {
					return err
				}
			}
		}
		return nil
	}
	if err := erbij(pad); err != nil {
		f.Close()
		return err // te veel mappen voor dit systeem: dan kijkt het programma zelf om de zoveel tijd
	}
	stop := context.AfterFunc(ctx, func() { f.Close() })
	defer stop()
	defer f.Close()
	buf := make([]byte, 64<<10)
	for {
		n, err := f.Read(buf)
		if err != nil {
			if ctx.Err() != nil {
				return nil
			}
			return err
		}
		for i := 0; i+unix.SizeofInotifyEvent <= n; {
			e := (*unix.InotifyEvent)(unsafe.Pointer(&buf[i]))
			naam := strings.TrimRight(string(buf[i+unix.SizeofInotifyEvent:i+unix.SizeofInotifyEvent+int(e.Len)]), "\x00")
			i += unix.SizeofInotifyEvent + int(binary.NativeEndian.Uint32(buf[i+12:i+16]))
			if e.Mask&unix.IN_IGNORED != 0 {
				delete(mappen, e.Wd)
				continue
			}
			if naam == zonder {
				continue
			}
			if e.Mask&unix.IN_ISDIR != 0 && e.Mask&(unix.IN_CREATE|unix.IN_MOVED_TO) != 0 {
				if d, ok := mappen[e.Wd]; ok {
					if err := erbij(filepath.Join(d, naam)); err != nil {
						seintje()
						return err
					}
				}
			}
			seintje()
		}
	}
}

// Installeer: op Linux doet het pakket dat.
func Installeer(string, bool) (bool, error) { return false, nil }
func Verwijder() error                      { return Meestarten(false, "") }
func Vraag(string, string) bool             { return true }
func Zeg(_, tekst string)                   { fmt.Fprintln(os.Stderr, tekst) }

// Plek is alleen op Windows nodig: daar zet het programma zichzelf neer.
func Plek() string { return "" }

// KanIcoon: zonder sessiebus kan er geen icoon bij de klok staan. Het programma werkt dan gewoon; openen gaat via het menu met apps.
func KanIcoon() bool { _, err := dbus.SessionBus(); return err == nil }
