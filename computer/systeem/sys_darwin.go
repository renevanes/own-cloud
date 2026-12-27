package systeem

import (
	"encoding/xml"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
)

// Soort is de naam die de cloud kent.
const Soort = "mac"

func gegevens() (string, error) {
	d, err := os.UserHomeDir()
	return filepath.Join(d, "Library", "Application Support", Naam), err
}
func vraagSysteem(naam string, a ...string) string {
	b, _ := exec.Command(naam, a...).Output()
	return strings.TrimSpace(string(b))
}
func computernaam() string { return vraagSysteem("/usr/sbin/scutil", "--get", "ComputerName") }

var eersteTaal = regexp.MustCompile(`[a-zA-Z]{2,3}(-[a-zA-Z]+)*`)

func taal() string {
	return eersteTaal.FindString(vraagSysteem("/usr/bin/defaults", "read", "-g", "AppleLanguages"))
}
func OpenAdres(url string) error { return exec.Command("/usr/bin/open", url).Run() }
func OpenMap(pad string) error   { return exec.Command("/usr/bin/open", "--", pad).Run() }

// De sleutel staat in een bestand dat alleen deze persoon kan lezen, op een schijf die FileVault versleutelt.
func Versleutel(b []byte) ([]byte, error) { return b, nil }
func Ontsleutel(b []byte) ([]byte, error) { return b, nil }

const agent = "nl.eigencloud.computer"

func agentPad() (string, error) {
	d, err := os.UserHomeDir()
	return filepath.Join(d, "Library", "LaunchAgents", agent+".plist"), err
}

// Meestarten zet het programma aan als iemand inlogt, of juist niet.
func Meestarten(aan bool, programma string) error {
	pad, err := agentPad()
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
	var q strings.Builder
	xml.EscapeText(&q, []byte(programma))
	return Schrijf(pad, fmt.Appendf(nil, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>%s</string>
<key>ProgramArguments</key><array><string>%s</string><string>--stil</string></array>
<key>RunAtLoad</key><true/>
<key>ProcessType</key><string>Background</string>
</dict></plist>
`, agent, q.String()), 0o644)
}

func Verwijder() error { return Meestarten(false, "") }

// Installeer: een Mac laat iemand het programma zelf naar Apps slepen. Vanaf de schijfkopie zelf werkt het niet blijvend; dat zeggen we.
func Installeer(programma string, _ bool) (bool, error) {
	if strings.HasPrefix(programma, "/Volumes/") || strings.Contains(programma, "/AppTranslocation/") {
		return false, ErrSleep
	}
	return false, nil
}

func aanhaal(s string) string {
	return `"` + strings.NewReplacer(`\`, `\\`, `"`, `\"`).Replace(s) + `"`
}

// Vraag stelt een vraag in een venstertje; waar = ja.
func Vraag(titel, tekst string) bool {
	return exec.Command("/usr/bin/osascript", "-e", "display dialog "+aanhaal(tekst)+" with title "+aanhaal(titel)).Run() == nil
}
func Zeg(titel, tekst string) {
	exec.Command("/usr/bin/osascript", "-e", "display dialog "+aanhaal(tekst)+" with title "+aanhaal(titel)+` buttons {"OK"} default button 1`).Run()
}

// Plek is alleen op Windows nodig: daar zet het programma zichzelf neer.
func Plek() string { return "" }

func KanIcoon() bool { return true }
