# De papieren voor de Cyber Resilience Act

De Europese wet voor de beveiliging van software (verordening (EU) 2024/2847) vraagt van de maker een technisch dossier, een risicoanalyse, een verklaring en
een datum tot wanneer er updates komen. Deze map houdt dat bij. Bij elke uitgave maakt de CI er één document van, zet het bij de versie op GitHub en vergelijkt
het met de vorige keer. Een jurist kan dat document nakijken; niemand hoeft daarvoor iets te verzamelen.

Dit is geen juridisch advies. Schrijf nergens dat Eigen Cloud aan de wet voldoet of een keurmerk heeft: dat zegt alleen de maker, door de verklaring te tekenen.

## Wat waar staat

| Bestand | Wat erin staat |
|---|---|
| `product.mjs` | Wat het product is, voor wie, uit welke delen, in welke groep het valt, en wat een gebruiker moet weten (bijlage II) |
| `risicos.mjs` | De risicoanalyse: per risico wat er kan gebeuren, wat eraan gedaan is, waar het bewijs staat en wat er overblijft |
| `ingangen.mjs` | Elk adres dat zonder inloggen antwoordt, elke poort, en wat de app van een telefoon mag |
| `eisen.mjs` | Hoe elke eis van bijlage I is ingevuld, en de stand van de normen |
| `vragen.mjs` | Wat een jurist moet nakijken, en wat de maker nog moet invullen |
| `lekken.json` | Opgeloste lekken. Staan op de pagina Veiligheid van de openbare site |
| `oordelen.json` | Wat de maker vond van een wijziging die ingrijpend kon zijn |
| `../web/shared/cra.js` | Tot wanneer er updates komen, en of de verklaring getekend is |

`node scripts/cra.mjs maak /tmp/dossier` maakt het document (`technisch-dossier.html`) en `dossier.json`. Met het `dossier.json` van een vorige versie erachter komt
het verschil erbij. In een uitgave doet `scripts/cra-uitgave.sh` dat, met de uitslagen van de proeven, en maakt er een pdf van. Lukt dat een keer niet, dan
komt de versie gewoon uit; met de hand kan het alsnog.

## Als je iets bouwt

`test/cra.test.ts` faalt als de papieren niet meer kloppen met de code. Dit doe je dan:

- **Een nieuw adres zonder inloggen, een nieuwe poort of een nieuwe toestemming in de app:** zet het in `ingangen.mjs`, in de groep waar het past, met de risico's
  waar het onder valt en wat het tegenhoudt.
- **Een nieuw soort gevaar** (iets wat nog bij geen enkel risico past): beschrijf het in `risicos.mjs`. Het dossier vraagt dan of het een ingrijpende wijziging
  is. Draai `node scripts/cra.mjs verschil <dossier.json van de laatste versie>`, neem het nummer over in `oordelen.json` en schrijf op wat je vindt en waarom:
  `{ "id": "risico:…@…", "oordeel": "niet ingrijpend", "waarom": "…", "datum": "2027-01-15", "door": "…" }`. Het is `ingrijpend` als het doel van het product
  verandert, of als er een gevaar bij komt of groter wordt dat de risicoanalyse niet voorzag. Dan moeten het hele dossier en de verklaring opnieuw. Twijfel je,
  laat het dan open: het blijft in het dossier staan tot er een oordeel is.
- **Een bestand verhuist** waar een maatregel naar verwijst: pas de verwijzing aan, en kijk of de maatregel er nog is.
- **Een lek is opgelost** en het herstel is uit: zet het in `lekken.json`. Pas dan, nooit eerder. Velden: `datum`, `wat`, `gevolg`, `ernst` (laag, gemiddeld,
  hoog of kritiek), `versies`, `opgelost` (het versienummer), `doen`, en onder `en` dezelfde drie teksten in het Engels (`wat`, `gevolg`, `doen`).

Deze map is openbaar. Een zwakke plek die nog open is hoort hier niet in, ook niet als vraag of als risico. Die gaat naar het adres in [SECURITY.md](../SECURITY.md).

## Als de maker klaar is om te tekenen

1. Vul in `product.mjs` de naam, het adres en het KvK-nummer in, en wie er tekent.
2. De termijn staat vast (keuze van Rene, 30-12-2026): tot het eind van het vijfde jaar na de uitgave, en elk jaar komt er een jaar bij. De datum staat op de site en in de app bij
   Servers. Anders kiezen kan in `web/shared/cra.js`, maar een datum die eenmaal beloofd is, wordt nooit korter.
3. Zet bij elke vraag in `vragen.mjs` het antwoord van de jurist (`antwoord`).
4. Teken de verklaring uit het dossier, en zet `VERKLARING` in `web/shared/cra.js`. Pas daarna mag er een CE-markering op de site of in de app.
5. Bewaar de getekende verklaring en het dossier van die versie zelf ook, minstens tien jaar. Uitgaven op GitHub worden nooit verwijderd.

Stopt Eigen Cloud ooit, zet dan `STOPT` op de laatste dag met updates. De datum schuift dan niet meer op.

## Als er iets misgaat

Een misbruikt lek of een ernstig voorval bij het maken of uitgeven meldt de maker via het NCSC: binnen 24 uur kort, binnen 72 uur een aanvulling, en een
eindverslag (14 dagen nadat het herstel uit is, of bij een voorval een maand na de aanvulling). Dat geldt al sinds 11-09-2026. Het
[meldformulier](https://www.ncsc.nl/cra-meldformulier) werkt zonder account; met eHerkenning kan het via MijnNCSC. Het beheer van de Dienst houdt de termijnen
bij en heeft de tekst klaar (BROKER.md, "Datalekken"). Licht ook de gebruikers in.

## Bronnen, nagekeken op 30-12-2026

- [De wet](https://eur-lex.europa.eu/eli/reg/2024/2847/oj): artikel 13 (plichten van de maker), 14 (melden), 28 en 31 (verklaring en dossier), 69 en 71 (vanaf wanneer),
  bijlage I (eisen), II (informatie voor gebruikers), V (verklaring) en VII (dossier).
- [Europese Commissie over het melden](https://digital-strategy.ec.europa.eu/en/policies/cra-reporting), en haar uitleg bij de wet van 27-07-2026, C(2026) 5252
  (ingrijpende wijziging, kern van een product, verwerking op afstand).
- [NCSC over het melden](https://www.ncsc.nl/wet-en-regelgeving/cyber-resilience-act-cra/melden). De toezichthouder in Nederland is de RDI.
- De eisen gelden vanaf 11-12-2027. Er is geen uitstel gevonden. Voor kleine bedrijven zou er een eenvoudiger formulier voor het dossier komen; dat was er nog niet.
