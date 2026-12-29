# Stijlen

Een stijl bepaalt hoe de app eruitziet: de vorm van knoppen, kaarten en balken, het lettertype, de kleuren en welke tekeningen er op een scherm staan. Je kiest
er een bij Meer, Stijl. Elke map hier is één stijl. Maak er gerust een bij: het kost niets, want een cloud en een toestel halen alleen de stijl op die iemand gebruikt.

Een stijl is **opmaak en geen code**. Hij kan dus niet bij je gegevens, en gaat niet stuk als een scherm verandert: de app tekent, de stijl zegt welke vorm en
geeft hem kleur. De zes stijlen die in de app zelf zitten (Strak, Vlak, Glas, Reliëf, Strip en Klassiek) staan in `web/shared/skins.css`.

## Los uitgegeven

Een stijl hoort niet bij een versie van de cloud. Voeg je een voorstel samen met alleen wijzigingen in `stijlen/`, dan komt er geen nieuwe versie: `.github/workflows/stijlen.yml`
kijkt het voorstel na en zet daarna elk gewijzigd pakket bij de uitgave [stijlen](https://github.com/renevanes/own-cloud/releases/tag/stijlen), met een lijst die ondertekend is met de
sleutel van Eigen Cloud. Een cloud kijkt daar elke dag, en als iemand de plank opent (`src/stijlen/winkel.ts`). Kiest iemand een stijl, dan haalt de cloud het pakket op, kijkt
het na en bewaart het in de database. Een nieuwe versie van een stijl die iemand gebruikt komt vanzelf mee; de eigenaar kan dat uitzetten bij Regels.

- Zet bij elke wijziging `versie` hoger en schrijf bij `nieuw` in één zin wat er beter is. Een versie die uit is verandert nooit meer; de controle let daarop.
- Fout uitgegeven? Zet hem goed met een hogere versie. Terug naar een lagere kan niet.
- Heeft de stijl iets nodig wat een oudere app niet heeft, zet dan `bouwstenen` hoger: een cloud die dat nog niet kan, krijgt hem niet te zien en houdt de versie die hij had.
- Wat hier staat zit ook in de servers, zodat de stijlen er zonder internet meteen zijn. Van dezelfde stijl telt de hoogste versie.

## Wat erin zit

| Bestand | |
| --- | --- |
| `stijl.json` | naam, versie, kleuren en welke tekeningen (hieronder) |
| `stijl.css` | de opmaak, helemaal binnen `:root[data-skin=<id>] { … }`; genest schrijven mag |
| `letter.woff2`, `letter.txt` | het lettertype en zijn licentie (SIL Open Font License); alleen de tekens die we gebruiken. Een tweede letter, bijvoorbeeld voor koppen, mag ernaast (`kop.woff2`) |
| `*.svg` | wat de opmaak verder nodig heeft, zoals een lijnenpatroon |
| `vandaag.webp`, `mail.webp`, `agenda.webp` | de plaatjes op de plank; `node scripts/stijlbeelden.mjs <id>` maakt ze |

Samen hooguit 400 kB. De opmaak haalt alleen bestanden uit de eigen map. `src/stijlen/pakket.ts` kijkt dat na; een pakket dat niet klopt doet niet mee.

## stijl.json

```json
{
  "id": "atlas", "naam": "Atlas", "versie": 1, "bouwstenen": 1,
  "over": { "nl": "Eén zin over de stijl.", "en": "One sentence about the style." },
  "nieuw": { "nl": "Wat deze versie beter maakt.", "en": "What this version improves." },
  "kleur": { "h": 165, "c": 0.55, "kleur": "#17493f", "tweede": "#e0703a" },
  "held": { "l": 0.302, "c": 0.044 }, "boven": true,
  "hoeken": "gewoon", "letter": "Hanken Grotesk",
  "vormen": { "dag": "rug", "cijfers": "staafjes", "post": "staafjes" }
}
```

- `id`: alleen kleine letters, 3 tot 12, gelijk aan de naam van de map.
- `versie`: een hoger getal bij elke wijziging. Heeft niets met de versie van de cloud te maken. `nieuw` mag weg zolang er maar één versie is.
- `bouwstenen`: wat de app minstens moet kunnen (`BOUWSTENEN` in `pakket.ts`).
- `kleur`: zoals een thema in `web/shared/stijl.js`: `h` en `c` zijn de tint van de vlakken, `kleur` is die van knoppen, `tweede` is wat er in een tekening uitspringt.
  Kiest iemand een thema, dan krijgt de stijl die kleuren. Schrijf daarom in de opmaak nooit een kleur die bij het thema hoort, maar gebruik de tokens.
- `held`: het vlak bovenaan een scherm. `"kleur"` is de volle kleur van de knoppen, `l` en `c` geven een donkere tint. Weglaten kan ook. De opmaak heeft dan `--held`,
  `--held-inkt` (letters erop) en `--held-zacht`. `boven: true` als de bovenbalk op de telefoon ook dat vlak is.
- `vormen`: welke tekening je krijgt voor je `dag`, je `cijfers` en je `post`. Laat je er een weg, dan staat die tekening er niet. Ze zijn code en geen onderdeel van een stijl, met klassen die
  met `bs-` beginnen. Wat er is:

  | `bouwstenen` | `dag` | `cijfers` | `post` | In |
  | --- | --- | --- | --- | --- |
  | 1 | `rug`, `balken`, `wijzerplaat` | `staafjes`, `getallen`, `klokjes` | `staafjes`, `balken`, `wijzerplaat` | `web/shared/bouwstenen.js` |
  | 2 | `koers`, `halten`, `plan`, `guilloche`, `ramen` | `lijntjes`, `halten`, `maten`, `rozetten`, `ramen` | `koers`, `halten`, `maten`, `guilloche`, `ramen` | `web/shared/bouwstenen-zakelijk.js` |

## Opbouw: een stijl die ook de indeling van een scherm bepaalt

Standaard verandert een stijl alleen hoe iets eruitziet. Met `opbouw` in `stijl.json` zegt hij ook wat er op een scherm staat en waar, en elke stijl mag dat helemaal op zijn eigen manier doen:

```json
"opbouw": {
  "vandaag": {
    "telefoon": ["lucht", ["week", "tijdlijn"], { "la": ["wacht", "rest"] }],
    "computer": [{ "breed": 6, "stukken": ["lucht", ["wacht"], "rest"] }, { "breed": 5, "stukken": [["week", "tijdlijn"]] }]
  },
  "mail": { "naast": ["tijdlijn"] }, "bericht": { "onder": ["antwoord"] }, "balk": { "telefoon": "plus", "computer": "breed" }
}
```

- Een scherm dat je weglaat blijft zoals het altijd was. Zonder `opbouw` verandert er niets.
- Een scherm is een rij van stukken, van boven naar beneden. Op elke plek mag staan:
  - `"zin"`: een stuk;
  - `["later"]`: één vel met die stukken erop;
  - `{ "naast": [...] }`: naast elkaar, zoals tegels;
  - `{ "rol": [...] }`: een deel dat zelf schuift, terwijl de rest blijft staan;
  - `{ "la": [...] }`: een la die je van onderaf omhoog trekt (alleen op de telefoon).
  Ze mogen in elkaar, tot drie diep.
- `vandaag.boven` (5): op de computer een rij over de hele breedte, met de kolommen eronder. Hoe hoog hij is bepaalt de opmaak (`.op-boven` en `.op-kolommen`).
- `vandaag.telefoon` is samen precies één scherm hoog. `vandaag.computer` zijn kolommen, met `breed` hoeveel ruimte elk krijgt. `vandaag.titel` zet op de telefoon de datum bovenaan in plaats van "Vandaag": `"datum"` (dinsdag 29 december) of `"dag"` (di 29 dec).
- `mail.naast`: een kolom naast je mail, vanaf 1560 punten breed. `mail.boven`: boven je inbox. `bericht.onder`: wat onder een geopende mail blijft staan.
- `balk`: de vorm van de balk, apart voor telefoon en computer.
  - `"plus"`: met een knop Nieuw erin (op de telefoon past er dan een app minder in);
  - `"zweeft"` (telefoon): los van de rand, met Nieuw ernaast;
  - `"breed"` (computer): de namen naast de iconen;
  - `"boven"` (computer): een rij bovenaan, met je scherm eronder over de volle breedte;
  - `"zoek"`: met één veld om te zoeken en te doen (`web/features/doebalk.js`), op de computer ook met Ctrl+K.
- `achter: "licht"`: het licht van de dag achter alle schermen. De kleuren staan dan op `body` als `--lucht-boven`, `--lucht-midden` en `--lucht-zon`; de stijl maakt er zelf een `--behang` van.
- `achter: "foto"` (5), of `foto-donker`, `foto-tint` en `foto-vak` (6): een foto achter de hele app (`web/features/achterfoto.js`). Iemand kiest zelf welke, of laat hem met de dag meelopen; de kleur van de knoppen gaat mee, tenzij iemand een thema koos.
  - `foto` is de foto zoals hij is, en in het donker gedimd. `foto-donker`: altijd wat gedimd, met witte letters. `foto-tint`: in één kleur, die van het thema (`--tint-licht` en `--tint-diep` zijn zelf te
    kiezen); de letters zijn wit en de knoppen houden de kleur van de stijl. `foto-vak`: scherp in het vak van het stuk `zicht`, met effen kleur eromheen.
  - De opmaak mag `#achterFoto` kleiner maken of ergens anders zetten, ook per scherm: bovenaan als omslag (Omslag), of met een `mask-image` die hem laat overlopen (Schemer). De app kijkt waar hij staat.
  - De opmaak maakt de vlakken: glas, of een vel. `--foto-klein` is de foto heel klein en wazig, voor een vel in de kleuren van de foto; een vaste kleur eroverheen houdt alles te lezen.
  - Staat er iets los op de foto, zeg dat dan met `--op-foto: ja` op dat stuk of op de bovenbalk, en geef het `color: var(--foto-inkt)`. De app legt er schaduw onder waar de foto te licht of te donker is.
    Een letter die in de andere kleur staat (donker, op een foto met witte letters) telt niet mee: die staat op een vlak. Een gevulde knop (`.btn`) heeft zijn eigen ondergrond: `color-mix(in srgb, var(--foto-tegen) 62%, transparent)`.
  - `test/browser/achterfoto.spec.ts` meet elke letter op elke foto.
- `bouwstenen` is dan minstens 3, en 4 voor alles wat Focus, Lucht en Blokken erbij brachten (`naast`, `rol`, `titel`, `boven`, `achter`, `stand`, de andere balken en de stukken met een 4 in de tabel). Wat met een 5 begint kwam met Panorama, met een 6 met Omslag, Schemer, Venster en Duotoon.

Los van de opbouw kan een stijl met `"stand": "donker"` uit zichzelf donker zijn. Kiest iemand zelf licht of donker, dan geldt dat.

| Stuk | Op | |
| --- | --- | --- |
| `lucht` | vandaag | groot wat er nu telt, onder een lucht die meeloopt met de zon; je dag is de boog. Zit ook het overzicht van de ochtend in |
| `week` | vandaag, mail | vandaag en zes dagen verder, met hoe vol ze zijn; kiest de dag van `tijdlijn` |
| `tijdlijn` | vandaag, mail | één dag per uur, met de vrije tijd ertussen |
| `wacht` | vandaag | mail, taken en klusjes die op je wachten, elk met één knop |
| `rest` | vandaag | de gewone blokken die iemand zelf koos en die nog in geen ander stuk zitten. Laat je hem weg, dan komt hij er vanzelf onderaan bij: niemand raakt iets kwijt |
| `zicht` (5) | vandaag | los op de foto: goedemorgen, en de afspraak die nu is of zo komt, met de kaart of het gesprek |
| `datum` (6) | vandaag | de dag als één heel groot getal, met de naam van de dag en de week; een tik opent Agenda |
| `antwoord` | bericht | snelle antwoorden en een veld om te beantwoorden |
| `zin` (4) | vandaag | je dag in één zin: wat er nu is of zo komt, en wat daarna. Zet de kleur van die afspraak in `--dag-kleur` |
| `groet` (4) | vandaag | goedemorgen, goedemiddag of goedenavond |
| `dagbalk` (4) | vandaag, mail | je dag als één liggende balk |
| `programma` (4) | vandaag, mail | je afspraken als kaarten onder elkaar, met de vrije tijd ertussen |
| `straks` (4) | vandaag | één grote kaart voor wat er nu of straks is, met de kaart of het gesprek; hoe dichtbij het is staat in `--deel` |
| `daarna`, `later` (4) | vandaag | de afspraak erna als tegel; de rest van de dag als lijst |
| `vrij` (4) | vandaag | je eerste vrije stuk, met een knop om het vast te zetten |
| `postgetal`, `takengetal`, `uren` (4) | vandaag | tegels met een groot cijfer: nieuwe mail, taken, en hoe vol je week is |
| `postlijst` (4) | vandaag | je laatste mails |
| `eerst` (4) | boven je inbox | de eerste mail waar iemand een antwoord op wil, met de vraag groot |
| `acties` (4) | bericht | klaar, later, inplannen en antwoorden onder je duim |

Een stuk is code: één bestand in `web/stukken/` met `export const stuk = { scherm, dekt, maak }`, dat zichzelf tekent met wat het krijgt (`web/features/opbouw.js`). `dekt` noemt de blokken van Vandaag die erin zitten,
`vult: true` geeft het de hoogte die over is. Zet de naam ook in `STUKKEN` (`src/stijlen/pakket.ts`; `test/opbouw.test.ts` vergelijkt ze) en verhoog `BOUWSTENEN` als er al een versie uit is zonder dat stuk. De opmaak
staat in `web/shared/opbouw.css`, `stukken.css` en `balken.css` en gebruikt alleen tokens; een stijl maakt het af. Bij Instellingen, Weergave en indeling, Indeling kan iemand per scherm de opbouw van een andere stijl kiezen.

## Een stijl maken

1. Kopieer een map en pas de naam aan. Draai de app met `npm run dev`: een wijziging zie je na verversen.
2. Begin met de waarden die `web/shared/skins.css` bovenaan gebruikt (`--behang`, `--kaart`, `--knop-rand`, `--kop-vlak` …). Daarmee klopt elk scherm al. Doe daarna pas het bijzondere.
3. Kijk op de telefoon en op de computer, in licht, donker en zwart, en met een thema als Hoog contrast.
4. `npm test -- test/stijlen.test.ts` en `npx playwright test skins` meten of alles leesbaar is en binnen zijn kader past. Een nieuwe map doet vanzelf mee. Heeft hij een gloed of een doorzichtig vlak onder letters, meet die dan op het beeld zelf (`test/helpers/opdepunten.ts`, voorbeeld `test/browser/stijldag.spec.ts`).
5. Maak de plaatjes en zet `versie` hoger.

Een nieuwe tekening is wel code: een functie in een bestand naast `web/shared/bouwstenen.js` (hulpjes staan in `tekenen.js`), aangesloten in `DAG`, `CIJFERS` of `POST`, met zijn naam in `VORMEN` (`pakket.ts`).
Heeft een stijl hem nodig, verhoog dan `BOUWSTENEN` en zet dat getal bij `bouwstenen` in de stijl.
