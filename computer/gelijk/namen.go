// Package gelijk houdt een map op deze computer gelijk met een map in de cloud.
//
// De regels, van belangrijk naar minder belangrijk:
//   - Er gaat nooit inhoud verloren. Veranderden beide kanten hetzelfde bestand, dan blijven beide versies staan.
//   - Een wijziging wint van weggooien.
//   - Zien we iets niet (map niet te lezen, schijf niet aangesloten, halve lijst), dan is dat nooit hetzelfde als "weg".
//   - Veel tegelijk weggooien gebeurt pas na een ja.
//
// Hoe: het geheugen (geheugen.go) weet hoe het was toen beide kanten gelijk waren. Elke ronde (ronde.go) legt de map op schijf en de lijst
// uit de cloud daarnaast en doet wat er nodig is. Alles wat een ronde doet mag halverwege misgaan: de volgende begint gewoon opnieuw.
package gelijk

import (
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"unicode/utf8"

	"golang.org/x/text/unicode/norm"
)

// EigenMap is de verborgen map in elke gekozen map: het merkteken, wat onderweg is en wat hier weggehaald is.
const EigenMap = ".eigencloud"

var rommel = regexp.MustCompile(`(?i)^(\._.*|\.DS_Store|\.Spotlight-V100|\.Trashes|\.fseventsd|\.TemporaryItems|\.DocumentRevisions-V100|\.metadata_never_index.*|Thumbs\.db|ehthumbs\.db|desktop\.ini|\$RECYCLE\.BIN|System Volume Information|Icon\r|~\$.*|\.~lock\..*#|\.~.*|.*\.(tmp|temp|part|crdownload|partial|download|swp|swx)|\.eigencloud.*|\.nfs[0-9a-f]+|\.fuse_hidden.*|\.goutputstream-.*|\.Trash-\d+|\.directory)$`)

// Negeer: tijdelijke bestanden en bestanden van het systeem zelf. Ze gaan niet naar de cloud en komen er ook niet vandaan.
func Negeer(naam string) bool { return rommel.MatchString(naam) }

func nfc(naam string) string { return norm.NFC.String(naam) }

var (
	vensterTekens   = regexp.MustCompile(`[<>:"|?*\\/\x00-\x1f]`)
	vensterNamen    = regexp.MustCompile(`(?i)^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)(\..*)?$`)
	vensterEinde    = regexp.MustCompile(`[. ]+$`)
	verbodenInCloud = regexp.MustCompile(`[/\\\x00-\x1f\x7f\x{202a}-\x{202e}\x{2066}-\x{2069}]`)
)

// lokaleNaam maakt van een naam uit de cloud een naam die op deze computer kan.
func lokaleNaam(naam, systeem string) string {
	if systeem == "windows" {
		naam = vensterTekens.ReplaceAllString(naam, "_")
		naam = vensterEinde.ReplaceAllStringFunc(naam, func(s string) string { return strings.Repeat("_", len(s)) })
		if vensterNamen.MatchString(naam) {
			naam = "_" + naam
		}
	}
	return strings.NewReplacer("/", "_", "\x00", "_").Replace(naam)
}

// cloudNaam maakt van een naam op deze computer een naam die de cloud aanneemt (cleanName in src/bestanden/basis.ts).
func cloudNaam(naam string) string {
	naam = strings.TrimSpace(verbodenInCloud.ReplaceAllString(nfc(naam), "_"))
	if naam == "" || naam == "." || naam == ".." {
		naam = "_"
	}
	return inkorten(naam, "")
}

// Zo lang mag een naam in de cloud zijn, in bytes. Elk systeem kan dat ook aan.
const langste = 240

// inkorten zet achtervoegsel voor de extensie en houdt de naam kort genoeg.
func inkorten(naam, achtervoegsel string) string {
	ext := filepath.Ext(naam)
	if len(ext) > 20 || ext == naam || strings.ContainsAny(ext, " ") {
		ext = ""
	}
	stam := strings.TrimSuffix(naam, ext)
	for len(stam)+len(achtervoegsel)+len(ext) > langste && stam != "" {
		_, n := utf8.DecodeLastRuneInString(stam)
		stam = stam[:len(stam)-n]
	}
	return stam + achtervoegsel + ext
}

// genummerd: "verslag.pdf" wordt "verslag (2).pdf".
func genummerd(naam string, n int) string { return inkorten(naam, " ("+strconv.Itoa(n)+")") }
