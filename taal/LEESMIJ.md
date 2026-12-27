# Talen

Eigen Cloud is in het Nederlands geschreven. In deze map staan de vertalingen; nu alleen Engels (`en`). De server vertaalt
een scherm als hij het verstuurt (`src/taal`), in de taal die iemand koos bij Instellingen, Weergave en regio. Wie niets koos,
krijgt de taal van zijn toestel. Kennen we die niet, dan Nederlands.

## Een scherm maken of wijzigen

1. Schrijf je tekst gewoon in het Nederlands in de code. Geen sleutels, geen functie eromheen.
2. Draai `npm run taal -- bij`. Nieuwe teksten komen met een lege vertaling in `taal/en/<pad van het bestand>.json`, en teksten
   die nergens meer staan gaan weg.
3. Vul de lege vertalingen in. `npm run taal` zegt wat er nog mist; `test/taal.test.ts` laat een voorstel zonder vertaling falen.

Elk bronbestand heeft een eigen vertaalbestand, en het script zet een nieuwe tekst op een eigen plek in plaats van onderaan. Zo
botsen twee mensen niet, ook niet in een bestand waar iedereen iets aan toevoegt, zoals het menu. Staat een tekst al vertaald bij een ander bestand,
dan hoeft het niet nog een keer. Is hij op twee plaatsen anders vertaald ("Aan" is On of To), dan kiest elk bestand zelf.

## Wat je moet weten

- `{0}`, `{1}` zijn ingevulde waarden. Ze mogen van plaats wisselen maar niet wegvallen. Tags als `<b>` ook niet.
- Een zin in stukken (`"afspra" + (n === 1 ? "ak" : "ken")`) is niet te vertalen. Schrijf hele woorden:
  `n === 1 ? "afspraak" : "afspraken"`.
- Eén los woord met een kleine letter kan ook code zijn. Dat wordt alleen vertaald als je het zelf in het vertaalbestand van dat
  bestand zet. Kijk dus even in het Engels naar je scherm.
- Vergelijk in code nooit met een tekst die op het scherm staat (`knop.textContent === "Opslaan"`). Gebruik een `data-`kenmerk.
- `"nl-NL"` bij datums en getallen wordt vanzelf de streek uit `taal/<taal>/taal.json`.
- Een bestand dat zelf met taal werkt (zoals `web/features/snel.js`) begint met `// taal: niet vertalen` en de reden.
- Wat mensen zelf schreven (mail, namen, taken) wordt nooit vertaald.

## Berichten van de server

De server maakt de Nederlandse zin en vertaalt hem in de taal van de lezer (`src/taal/berichten.ts`). Foutmeldingen in `error` gaan
vanzelf goed. Voor de rest:

- **Antwoord van een route**: velden als `title` en `detail` worden alleen vertaald bij routes zonder gegevens van mensen
  (`EIGEN` in `berichten.ts`). Zet een nieuwe route daar alleen bij als er geen namen, post of titels van iemand in staan.
- **Melding**: `meld()` vertaalt hele zinnen zelf. Staat er iets van iemand zelf in (een taaktitel), vertaal dan alleen je eigen
  woorden met `vertaalBericht(taalVoor(userId), "…", { los: true })` en geef `vertaald: true` mee. Staat er zeker niets van
  mensen in, geef dan `eigen: true` mee; dan vertalen ook korte teksten.
- Datums in een bericht: `toLocaleDateString(streek(taal), …)` in plaats van `"nl-NL"`.

## De console en de Android-app

De console (`src/console`, `web-console`) werkt hetzelfde. In de Android-app zitten de schermen al vertaald: `scripts/taal-app.ts`
maakt ze bij het bouwen (`assets/www-en`), en `Taal.java` kiest. Daarom heeft het bouwen van de app ook `npm ci` nodig.

**Java** (`android/app`, `android/core`): schrijf ook daar gewoon Nederlands. Java zoekt de zin terug vlak voordat hij in beeld komt
(`Vertaler.java`, dezelfde regels als `berichten.ts`; `scripts/golden.ts` vergelijkt ze). Wat naar een scherm gaat (`event(…)`, een
antwoord met `error`) gaat vanzelf goed. Zet om de rest `Taal.t(context, "…")`: een Toast, een venster, een melding, een widget.
Nooit om iets van de gebruiker zelf, zoals een onderwerp. Namen van schermen en widgets staan in `res/values`; `values-en` wordt gemaakt.

## De Dienst voor aanbieders

Het beheerscherm (`web-dienst`) en de antwoorden (`src/broker`) werken hetzelfde; `EIGEN_ROUTES` in `src/broker/taal.ts` zegt welke
antwoorden helemaal vertaald mogen worden. Verder:

- **Mail aan een klant**: `mailKlant(ctx.mail, klant, onderwerp, tekst)`. Die kent de taal van de klant. Komt een stuk van een mens
  (een naam, een antwoord), schrijf dan `(vast) => `… ${vast(naam)} …``; dat stuk blijft zoals het is. Voor andere teksten doet
  `vertaalOm` hetzelfde.
- De app en de console geven hun taal mee in `X-Taal`. Ze krijgen Nederlandse antwoorden terug en vertalen die zelf.
- De voorwaarden en privacyverklaring (`juridisch.ts`) en de opdrachtregel blijven Nederlands.

## Een taal erbij

1. Maak `taal/<code>/taal.json` met `{ "naam": "Deutsch", "streek": "de-DE" }` en zet de taal in `web/shared/talen.js`.
2. Draai `npm run taal -- bij` en vul alles in.
3. Knopiconen kiezen op de Engelse of Nederlandse tekst (`web/shared/knopiconen.js`), en snel toevoegen leest een zin per taal
   (`web/features/snel-en.js`). Maak daar ook een versie voor de nieuwe taal.
