// Eigen Cloud op je computer: houdt mappen gelijk met je eigen cloud. Uitleg: LEESMIJ.md.
package main

import (
	"context"
	"fmt"
	"io"
	"log"
	"os"
	"os/signal"
	"path/filepath"
	"sync"
	"syscall"
	"time"

	"fyne.io/systray"

	"eigencloud/computer/bijwerken"
	"eigencloud/computer/icoon"
	"eigencloud/computer/programma"
	"eigencloud/computer/systeem"
)

// versie zet de bouw erin: -ldflags "-X main.versie=1.12".
var versie = "0"

func main() {
	var stil, geenIcoon, weg bool
	for _, a := range os.Args[1:] {
		switch a {
		case "--stil": // begint mee met de computer: geen venster openen
			stil = true
		case "--geen-icoon": // voor tests en een computer zonder scherm
			geenIcoon = true
		case "--versie":
			fmt.Println(versie)
			return
		case "--verwijder":
			weg = true
		}
	}
	if weg {
		verwijder(stil)
		return
	}
	gegevens, err := systeem.Gegevens()
	if err != nil {
		systeem.Zeg(systeem.Naam, zeg("Het programma kan zijn eigen map niet maken: ", "The program cannot create its own folder: ")+err.Error())
		os.Exit(1)
	}
	logboek(gegevens)
	eigen, err := os.Executable()
	if err != nil {
		log.Fatal(err)
	}
	zetVersie(versie)
	thuis := os.Getenv("EIGEN_CLOUD_PROGRAMMA") // een nieuwere versie weet zo waar het geïnstalleerde programma staat
	var p *programma.Programma
	var straks string // na het stoppen meteen verder met deze versie
	b, err := bijwerken.Maak(versie, gegevens, func(pad string) error { straks = pad; p.StopNu(); return nil })
	if err != nil {
		log.Fatal(err)
	}
	if thuis == "" {
		if os.Getenv("EIGEN_CLOUD_GEGEVENS") == "" {
			nieuw, err := systeem.Installeer(eigen, !stil)
			if err != nil {
				log.Print(err)
				if err == systeem.ErrSleep {
					systeem.Zeg(systeem.Naam, zeg("Sleep Eigen Cloud eerst naar de map Apps en open hem daar.", "First drag Eigen Cloud to the Applications folder and open it there."))
					return
				}
				systeem.Zeg(systeem.Naam, zeg("Installeren lukte niet: ", "Installing failed: ")+err.Error())
				return
			}
			if nieuw {
				programma.Stop() // een oudere versie die nog draait
				if err := startLos(systeem.Plek(), nil); err != nil {
					systeem.Zeg(systeem.Naam, err.Error())
				}
				return
			}
		}
		if adres, al := programma.AlOpen(); al {
			if !stil {
				systeem.OpenAdres(adres)
			}
			return
		}
		if nieuwste := b.Nieuwste(); nieuwste != "" {
			err := start(nieuwste, eigen, os.Args[1:])
			if err == nil {
				return
			}
			log.Print(err)
		}
		thuis = eigen
	}

	if !systeem.Alleen(20 * time.Second) { // het begon net twee keer tegelijk; de ander is er al
		if adres, al := programma.AlOpen(); al && !stil {
			systeem.OpenAdres(adres)
		}
		return
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	p, err = programma.Nieuw(ctx, versie)
	if err != nil {
		systeem.Zeg(systeem.Naam, zeg("De instellingen zijn niet te lezen: ", "The settings cannot be read: ")+err.Error())
		os.Exit(1)
	}
	p.Pad = thuis
	anders := make(chan struct{}, 1) // er is iets veranderd voor het icoon
	p.Gedaan = func() {
		select {
		case anders <- struct{}{}:
		default:
		}
	}
	if versie != "0" {
		p.Bijwerker = b
	}
	dicht, err := p.Luister()
	if err != nil {
		systeem.Zeg(systeem.Naam, err.Error())
		os.Exit(1)
	}
	p.Mee()
	time.AfterFunc(time.Minute, b.Goed)

	var klaar sync.WaitGroup
	klaar.Add(1)
	go func() { defer klaar.Done(); p.Draai() }()
	if !stil {
		systeem.OpenAdres(p.Adres())
	}
	p.StopNu = stop
	afronden := func() {
		<-ctx.Done()
		klaar.Wait()
		dicht()
		if straks == "" {
			return
		}
		a := []string{"--stil"}
		if geenIcoon {
			a = append(a, "--geen-icoon")
		}
		if err := start(straks, thuis, a); err != nil {
			log.Print(err)
		}
	}
	if geenIcoon || !systeem.KanIcoon() {
		afronden()
		return
	}
	// Het icoon hoort bij het systeem en kan daarop wachten; stoppen en bijwerken gaan daarom hun eigen gang.
	gedaan := make(chan struct{})
	go func() {
		afronden()
		close(gedaan)
		systray.Quit()
		time.Sleep(5 * time.Second)
		os.Exit(0)
	}()
	systray.Run(func() { bijDeKlok(p, anders) }, func() {})
	stop()
	<-gedaan
}

// bijDeKlok zet het icoon neer met een klein menu.
func bijDeKlok(p *programma.Programma, anders <-chan struct{}) {
	en := p.Engels()
	t := func(nl, engels string) string {
		if p.Engels() {
			return engels
		}
		return nl
	}
	systray.SetIcon(icoon.Geef("goed"))
	systray.SetTooltip(systeem.Naam)
	open := systray.AddMenuItem(t("Openen", "Open"), "")
	regel := systray.AddMenuItem("", "")
	regel.Disable()
	systray.AddSeparator()
	pauze := systray.AddMenuItem(t("Een uur pauze", "Pause for an hour"), "")
	verder := systray.AddMenuItem(t("Verder gaan", "Resume"), "")
	verder.Hide()
	systray.AddSeparator()
	stop := systray.AddMenuItem(t("Stoppen", "Quit"), "")
	systray.SetOnTapped(func() { systeem.OpenAdres(p.Adres()) })

	was := ""
	laatZien := func() {
		fase, n := p.Kort()
		if nu := fmt.Sprint(fase, n, p.Engels()); nu == was {
			return
		} else {
			was = nu
		}
		plaat, tekst := "goed", t("Alles is gelijk", "Everything is in sync")
		switch fase {
		case "los":
			plaat, tekst = "weg", t("Nog niet gekoppeld", "Not linked yet")
		case "opnieuw":
			plaat, tekst = "let_op", t("Koppel deze computer opnieuw", "Link this computer again")
		case "kiezen":
			plaat, tekst = "let_op", t("Kies welke mappen", "Choose your folders")
		case "offline":
			plaat, tekst = "weg", t("Geen verbinding met je cloud", "No connection to your cloud")
		case "pauze":
			plaat, tekst = "pauze", t("Pauze", "Paused")
		case "vraag":
			plaat, tekst = "let_op", t("Er is een vraag voor je", "There is a question for you")
		case "probleem":
			plaat, tekst = "let_op", t("Er is iets mis", "Something is wrong")
		case "bezig":
			plaat, tekst = "bezig", t("Bezig met gelijk maken", "Syncing")
			if n > 0 {
				tekst += fmt.Sprintf(" (%d)", n)
			}
		}
		systray.SetIcon(icoon.Geef(plaat))
		systray.SetTooltip(systeem.Naam + ": " + tekst)
		regel.SetTitle(tekst)
		if e := p.Engels(); e != en {
			en = e
			open.SetTitle(t("Openen", "Open"))
			pauze.SetTitle(t("Een uur pauze", "Pause for an hour"))
			verder.SetTitle(t("Verder gaan", "Resume"))
			stop.SetTitle(t("Stoppen", "Quit"))
		}
		if fase == "pauze" {
			pauze.Hide()
			verder.Show()
		} else {
			verder.Hide()
			pauze.Show()
		}
	}
	laatZien()
	go func() {
		for {
			select {
			case <-anders:
				laatZien()
			case <-open.ClickedCh:
				systeem.OpenAdres(p.Adres())
			case <-pauze.ClickedCh:
				go p.Pauzeer(time.Now().Add(time.Hour).Unix()) // wacht tot alles stil is

			case <-verder.ClickedCh:
				go p.Pauzeer(0)
			case <-stop.ClickedCh:
				p.StopNu()
			}
		}
	}()
}

func zeg(nl, engels string) string {
	if systeem.Engels() {
		return engels
	}
	return nl
}

func verwijder(stil bool) {
	if !stil && !systeem.Vraag(systeem.Naam, zeg("Eigen Cloud van deze computer halen? Je bestanden blijven staan, hier en in je cloud. Alleen wat hier nog niet opgehaald was, staat straks alleen nog in je cloud.", "Remove Eigen Cloud from this computer? Your files stay where they are, here and in your cloud. Only what was not fetched here yet will then be in your cloud alone.")) {
		return
	}
	programma.Stop()
	if err := programma.MaakAllesGewoon(); err != nil {
		if !stil {
			systeem.Zeg(systeem.Naam, zeg("Verwijderen lukt nog niet. Sluit de bestanden uit je map met Eigen Cloud en probeer het nog een keer.", "Removing does not work yet. Close the files from your Eigen Cloud folder and try again.")+"\n\n"+err.Error())
		}
		os.Exit(1)
	}
	if err := systeem.Verwijder(); err != nil {
		systeem.Zeg(systeem.Naam, err.Error())
	}
}

// logboek houdt bij wat er misging, op deze computer. Er gaat niets van naar buiten.
func logboek(gegevens string) {
	pad := filepath.Join(gegevens, "logboek.txt")
	if i, err := os.Stat(pad); err == nil && i.Size() > 1<<20 {
		os.Rename(pad, pad+".oud")
	}
	if f, err := os.OpenFile(pad, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600); err == nil {
		log.SetOutput(io.MultiWriter(f, os.Stderr))
	}
}
