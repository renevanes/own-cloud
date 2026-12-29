# De openbare site

Staat op <https://renevanes.github.io/own-cloud/>. `npm run site` bouwt hem in `build/site`; `.github/workflows/pages.yml` zet hem
online na elke wijziging op `main`. Er komt geen nieuwe versie van de app door.

- Teksten: `*.html` (Nederlands). Vertalen gaat zoals overal: `npm run taal -- bij` en `taal/en/site/` invullen (`taal/LEESMIJ.md`).
- `_schil.html` is de kop en voet van elke pagina, `zinnen.js` de tekst bij stukken die `scripts/site.ts` zelf maakt.
- Onderaan elke pagina staan de versie van de site en de dag van de laatste wijziging. Die komen vanzelf uit de geschiedenis van git
  (`versie()` in `scripts/site.ts`); er is niets op te hogen.
- Prijzen komen uit `src/broker/config.ts`, het oordeel over aanbieders uit `web/shared/soevereiniteit.js`. Typ ze niet over.
- De films en de beelden van de app zijn met verzonnen gegevens gemaakt.
- Een beeld van de app met tekst erin staat er per taal: Nederlands in `site/beeld/`, Engels in `site/beeld/en/` (`%%wortel%%beeld/%%taalmap%%naam.webp`).
  `npm run films -- beelden` maakt ze opnieuw uit de app zelf (`scripts/films/beelden.ts`), bijvoorbeeld als de app er anders uit gaat zien.
- De stem in de films is een computerstem (Supertonic 3). De licentie (BigScience Open RAIL-M, bijlage A onder e) eist dat dat erbij staat.
  Het staat in de voet van elke pagina (`_schil.html`); haal het daar niet weg.

## De hulp

`hulp.html` en alle `hulp-….html` maakt `scripts/hulp.ts` uit teksten die er al zijn, in elke taal. Elke uitleg staat dus op één plek:

- **Een vraag met een antwoord**: `src/wegwijzer/hulp.ts`. Dat is dezelfde lijst als de zoekbalk en de assistent in de app gebruiken.
- **Welke instelling waar zit**: `web/shared/menu.js`. **Wat een app doet**: `web/shared/basisapps.js`, en bij een app uit Meer wat hij zelf aanmeldt
  (`registreerOnderdeel`). Een nieuwe app of een nieuw scherm krijgt dus vanzelf een plek in de hulp.
- **Een stuk uitleg vooraf** (niet nodig): `hulp/<pagina>.html`. Zet daar alleen in wat een los antwoord niet zegt.
- **De indeling**: `hulp.js`, met de groepen en de pagina's die geen app zijn.

De app zelf wijst in het menu achter de naam van elke app naar de pagina bij het scherm waar je bent (`web/features/appmenu.js`; welke pagina kiest `web/shared/hulpadres.js`).
Een pagina hernoemen betekent dus dat een oudere app de oude zoekt: laat `hulp-<naam>.html` heten zoals het heet. `test/hulp.test.ts` kijkt of elk scherm een pagina heeft.

De teksten uit de app gaan met een gewone versie mee; elke nacht bouwt `pages.yml` de site opnieuw, dus dan staan ze er.

## De korte filmpjes

`npm run films` maakt ze: hij start een lege cloud met verzonnen spullen, bedient de app echt, laat de stem de zinnen zeggen en zet het in `video/hulp/`. Eén filmpje is één bestand in
`scripts/films/film/`, met per stap een zin (Nederlands en Engels) en wat er dan gebeurt. Het komt vanzelf op de goede hulppagina en in het overzicht.

- Nieuw filmpje: kopieer een bestaand bestand en draai `npm run films -- <naam> --schets`. Dat zet binnen een halve minuut alle stappen op één plaat in `/tmp`. Klopt het, dan zonder `--schets`.
- Ziet de app er anders uit, of is een knop verhuisd? `npm run films` (een kwartier voor alles) of alleen de filmpjes die het raakt. Elke keer komt er zo'n 10 MB bij in de geschiedenis van git, dus
  niet bij elke kleine wijziging.
- Alleen als een filmpje echt iets toevoegt: iets wat je moet zien, in hooguit vijf of zes stappen en ruim binnen een minuut. Anders is een antwoord in de hulp beter.
- ffmpeg en de stem komen de eerste keer uit npm (`scripts/films/gereedschap.ts`). Staat er geen Chromium van Playwright, geef er dan een op met `EIGEN_CHROMIUM=<pad>`.

## Afspraken over de inhoud

- **De site beschrijft hoe Eigen Cloud is als alles er staat** (keuze van Rene, 26-12-2026), in de tegenwoordige tijd: geen "straks",
  "later" of "zo wordt het", en geen kanttekeningen of testverslagen. `stand.html` is de pagina over het idee.
- Niemand mag denken dat hij al iets bestelt of betaalt. Dat lossen we op bij de knop zelf: in `prijzen.html` laat je interesse weten, met
  daaronder één regel dat bestellen nog niet open is. Staat bij de standaardaanbieder in `aanbieders.json` `"wachtlijst": true`, dan
  wordt het vanzelf een knop naar zijn wachtlijst (BROKER.md, "Wachtlijst"). Die regel gaat weg als Rene bestellen opent. Geen bedrag, korting of termijn noemen die Rene niet heeft gekozen.
- Geen verzonnen klanten, ervaringen of cijfers. Niets van iemands eigen servers, adressen of gegevens.
- Niets laden van een ander adres: geen lettertypen, tellers of kaarten van buiten.
