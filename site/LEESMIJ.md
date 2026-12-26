# De openbare site

Staat op <https://renevanes.github.io/own-cloud/>. `npm run site` bouwt hem in `build/site`; `.github/workflows/pages.yml` zet hem
online na elke wijziging op `main`. Er komt geen nieuwe versie van de app door.

- Teksten: `*.html` (Nederlands). Vertalen gaat zoals overal: `npm run taal -- bij` en `taal/en/site/` invullen (`taal/LEESMIJ.md`).
- `_schil.html` is de kop en voet van elke pagina, `zinnen.js` de tekst bij stukken die `scripts/site.ts` zelf maakt.
- Onderaan elke pagina staan de versie van de site en de dag van de laatste wijziging. Die komen vanzelf uit de geschiedenis van git
  (`versie()` in `scripts/site.ts`); er is niets op te hogen.
- Prijzen komen uit `src/broker/config.ts`, het oordeel over aanbieders uit `web/shared/soevereiniteit.js`. Typ ze niet over.
- De films en de beelden van de app zijn met verzonnen gegevens gemaakt.
- De stem in de films is een computerstem (Supertonic 3). De licentie (BigScience Open RAIL-M, bijlage A onder e) eist dat dat erbij staat.
  Het staat in de voet van elke pagina (`_schil.html`); haal het daar niet weg.

Afspraken over de inhoud:

- **De site vertelt waar het heen gaat** (keuze van Rene, 26-12-2026), zonder kanttekeningen en testverslagen in de tekst. `stand.html` is
  de pagina over het doel en de weg ernaartoe.
- Laat niemand denken dat iets al te koop of te gebruiken is als dat niet zo is: zet het in de toekomst ("straks", "daarna").
  Bestellen blijft iets voor later tot Rene het opent. Geen bedrag, korting of termijn noemen die Rene niet heeft gekozen.
- Geen verzonnen klanten, ervaringen of cijfers. Niets van iemands eigen servers, adressen of gegevens.
- Niets laden van een ander adres: geen lettertypen, tellers of kaarten van buiten.
