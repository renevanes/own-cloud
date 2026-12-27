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
- De stem in de films is een computerstem (Supertonic 3). De licentie (BigScience Open RAIL-M, bijlage A onder e) eist dat dat erbij staat.
  Het staat in de voet van elke pagina (`_schil.html`); haal het daar niet weg.

Afspraken over de inhoud:

- **De site beschrijft hoe Eigen Cloud is als alles er staat** (keuze van Rene, 26-12-2026), in de tegenwoordige tijd: geen "straks",
  "later" of "zo wordt het", en geen kanttekeningen of testverslagen. `stand.html` is de pagina over het idee.
- Niemand mag denken dat hij al iets bestelt of betaalt. Dat lossen we op bij de knop zelf: in `prijzen.html` laat je interesse weten, met
  daaronder één regel dat bestellen nog niet open is. Staat bij de standaardaanbieder in `aanbieders.json` `"wachtlijst": true`, dan
  wordt het vanzelf een knop naar zijn wachtlijst (BROKER.md, "Wachtlijst"). Die regel gaat weg als Rene bestellen opent. Geen bedrag, korting of termijn noemen die Rene niet heeft gekozen.
- Geen verzonnen klanten, ervaringen of cijfers. Niets van iemands eigen servers, adressen of gegevens.
- Niets laden van een ander adres: geen lettertypen, tellers of kaarten van buiten.
