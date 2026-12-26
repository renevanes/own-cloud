# De openbare site

Staat op <https://renevanes.github.io/own-cloud/>. `npm run site` bouwt hem in `build/site`; `.github/workflows/pages.yml` zet hem
online na elke wijziging op `main`. Er komt geen nieuwe versie van de app door.

- Teksten: `*.html` (Nederlands). Vertalen gaat zoals overal: `npm run taal -- bij` en `taal/en/site/` invullen (`taal/LEESMIJ.md`).
- `_schil.html` is de kop en voet van elke pagina, `zinnen.js` de tekst bij stukken die `scripts/site.ts` zelf maakt.
- Prijzen komen uit `src/broker/config.ts`, het oordeel over aanbieders uit `web/shared/soevereiniteit.js`. Typ ze niet over.
- De films en de beelden van de app zijn met verzonnen gegevens gemaakt.
- De stem in de films is een computerstem (Supertonic 3). Volgens de licentie moet dat erbij staan; `scripts/site.ts` zet het onder elke film.

Afspraken over de inhoud:

- **Beloof niets wat er niet is.** `stand.html` zegt wat in het echt is gebruikt, wat alleen is getest en wat er nog niet is. Komt
  er iets af, werk die pagina dan bij, met de datum.
- Bestellen staat er als "kan nog niet" tot Rene het opent. Geen bedrag, korting of termijn noemen die Rene niet heeft gekozen.
- Geen verzonnen klanten, ervaringen of cijfers. Niets van iemands eigen servers, adressen of gegevens.
- Niets laden van een ander adres: geen lettertypen, tellers of kaarten van buiten.
