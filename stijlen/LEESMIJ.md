# Stijlen

Een stijl bepaalt hoe de app eruitziet: de vorm van knoppen, kaarten en balken, het lettertype, de kleuren en welke tekeningen er op een scherm staan. Je kiest
er een bij Meer, Stijlen. Elke map hier is één stijl. Maak er gerust een bij: het kost niets, want een cloud en een toestel halen alleen de stijl op die iemand gebruikt.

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

## Een stijl maken

1. Kopieer een map en pas de naam aan. Draai de app met `npm run dev`: een wijziging zie je na verversen.
2. Begin met de waarden die `web/shared/skins.css` bovenaan gebruikt (`--behang`, `--kaart`, `--knop-rand`, `--kop-vlak` …). Daarmee klopt elk scherm al. Doe daarna pas het bijzondere.
3. Kijk op de telefoon en op de computer, in licht, donker en zwart, en met een thema als Hoog contrast.
4. `npm test -- test/stijlen.test.ts` en `npx playwright test skins` meten of alles leesbaar is en binnen zijn kader past. Een nieuwe map doet vanzelf mee.
5. Maak de plaatjes en zet `versie` hoger.

Een nieuwe tekening is wel code: een functie in een bestand naast `web/shared/bouwstenen.js` (hulpjes staan in `tekenen.js`), aangesloten in `DAG`, `CIJFERS` of `POST`, met zijn naam in `VORMEN` (`pakket.ts`).
Heeft een stijl hem nodig, verhoog dan `BOUWSTENEN` en zet dat getal bij `bouwstenen` in de stijl.
