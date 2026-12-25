/**
 * Meet notities zoeken op betekenis met het echte model (workflow Betekenis-proef): vindt een vraag in andere woorden de goede notitie,
 * wat levert een vraag op waar niets bij hoort, en hoeveel tijd en geheugen kost het. Gebruik: tsx scripts/betekenis-proef.ts <map> [woorden]
 */
import fs from "node:fs";
import path from "node:path";
import { Rekenaar } from "../src/betekenis/rekenen.js";
import { Stukjes } from "../src/betekenis/stukjes.js";

const [map, wat] = process.argv.slice(2), bestanden = { tekst: path.join(map, "tekst"), woorden: path.join(map, "woorden") };
/** De notitie, en vragen die hem horen te vinden zonder dezelfde woorden te gebruiken. */
const NOTITIES: [string, string[]][] = [
  ["Vakantiehuis Ameland: het netwerk heet Duinzicht en de code is zeester42", ["internet wachtwoord van het huisje", "how do I get online on the island"]],
  ["Lasagne van oma: gehakt, tomaat, bechamel, 45 minuten op 180 graden", ["recept met pasta uit de oven", "Italian dinner recipe"]],
  ["Boodschappen: melk, brood, kaas, appels en wasmiddel", ["wat moet ik halen in de supermarkt"]],
  ["Banden gewisseld bij garage Jansen, profiel nog 5 mm, volgende beurt in mei", ["onderhoud van de auto", "when did I service the car"]],
  ["Ideeën voor papa's verjaardag: boek over de oorlog, fles whisky, dagje vissen", ["cadeau voor mijn vader", "present for dad"]],
  ["Fysio zegt: elke dag drie keer rekken, niet zwaar tillen, over zes weken terug", ["oefeningen voor mijn rug", "wat zei de therapeut"]],
  ["Meterstanden 1 januari: stroom 14522, gas 8311, water 402", ["energieverbruik doorgeven"]],
  ["Noor heeft op 12 maart zwemdiploma B gehaald", ["wanneer kon mijn dochter zwemmen"]],
  ["De loodgieter komt donderdag voor de lekkende kraan in de badkamer", ["reparatie in huis", "water drupt"]],
  ["Kat naar de dierenarts: prik tegen kattenziekte, pil tegen wormen over drie maanden", ["inenting van het huisdier", "vet appointment for the cat"]],
  ["Vergadering bestuur: contributie gaat naar 30 euro, nieuwe penningmeester gezocht", ["lidmaatschap van de vereniging wordt duurder"]],
  ["Tomaten in april zaaien, pas na ijsheiligen naar buiten, veel water geven", ["groente kweken in de moestuin", "gardening"]],
  ["Paspoort verloopt in september, foto laten maken en afspraak bij de gemeente", ["reisdocument vernieuwen"]],
  ["Film gezien met Karin: mooi maar te lang, liever de volgende keer naar een komedie", ["wat vond ik van de bioscoop"]],
  ["Slotgracht, kasteel en speeltuin: leuk uitje met de kinderen bij regen", ["wat kunnen we doen met slecht weer"]],
  ["Hypotheek loopt af in 2031, rente nu 1,8 procent vast", ["lening voor het huis"]],
  ["Medicijn: eerste week een halve tablet, daarna een hele, niet met alcohol", ["dosering van mijn pillen"]],
  ["Sleutel ligt bij de buren op nummer 14", ["ik ben buitengesloten"]],
  ["Hardlopen: 5 km in 28 minuten, doel is 10 km in het voorjaar", ["sport en conditie", "running goals"]],
  ["Contract telefoon opzeggen voor 1 november, anders een jaar verlengd", ["mobiel abonnement stoppen"]],
];
const LOS = ["hoofdstad van Mongolië", "kwantummechanica", "schaakopening", "vulkaan op IJsland", "beursgang van een bedrijf", "gitaar leren spelen", "de dinosaurus", "belastingaangifte bij de notaris", "satellite launch", "breipatroon voor een trui"];
if (wat === "woorden") {
  const s = new Stukjes(bestanden.woorden), zinnen = [...NOTITIES.flat(2), ...LOS, "Één café — ½ liter; 20°C… ＡＢＣ", "日本語のメモ", "ik\tben  thuis\n\nmorgen", "x", "emoji 🎉🎉 feest", "https://voorbeeld.nl/pad?x=1&y=2", "IJsbeer ĳs ﬁets"];
  console.log(JSON.stringify(zinnen.map((zin) => ({ zin, ids: s.splits(zin) })))); process.exit();
}
const mb = (s: string) => Math.round(Number(new RegExp(`^${s}:\\s+(\\d+)`, "m").exec(fs.readFileSync("/proc/self/status", "utf8"))![1]) / 1024), punt = (a: Float32Array, b: Float32Array) => a.reduce((s, x, i) => s + x * b[i], 0);
const r = new Rekenaar(bestanden); let t = performance.now(); await r.reken("vraag", "hallo"); console.log(`laden: ${Math.round(performance.now() - t)} ms, nu ${mb("VmRSS")} MB, hoogste ${mb("VmHWM")} MB`);
t = performance.now(); const v: Float32Array[] = []; for (const [n] of NOTITIES) v.push(await r.reken("stuk", n)); console.log(`korte notitie: ${Math.round((performance.now() - t) / v.length)} ms`);
t = performance.now(); await r.reken("stuk", NOTITIES.map((n) => n[0]).join(". ").slice(0, 700)); console.log(`stuk van 700 tekens: ${Math.round(performance.now() - t)} ms, hoogste ${mb("VmHWM")} MB`);
let eerste = 0, drie = 0, totaal = 0; const goed: number[][] = [], fout: number[][] = [], los: number[][] = [];
const maten = (s: number[], i: number) => { const gem = s.reduce((a, b) => a + b, 0) / s.length, sd = Math.sqrt(s.reduce((a, b) => a + (b - gem) ** 2, 0) / s.length); return [s[i], s[i] - gem, (s[i] - gem) / sd]; };
for (const [i, [, vragen]] of NOTITIES.entries()) for (const q of vragen) {
  const w = await r.reken("vraag", q), s = v.map((x) => punt(w, x)), plek = s.filter((x) => x > s[i]).length; totaal++; if (!plek) eerste++; if (plek < 3) drie++;
  goed.push(maten(s, i)); s.forEach((_, k) => { if (k !== i) fout.push(maten(s, k)); });
  console.log(`${String(plek + 1).padStart(2)}  ${maten(s, i).map((x) => x.toFixed(3)).join("  ")}  beste andere ${Math.max(...s.filter((_, k) => k !== i)).toFixed(3)}  ${q}`);
}
for (const q of LOS) { const w = await r.reken("vraag", q), s = v.map((x) => punt(w, x)); los.push(maten(s, s.indexOf(Math.max(...s)))); console.log(`los  ${los.at(-1)!.map((x) => x.toFixed(3)).join("  ")}  ${q}`); }
console.log(`\n${eerste} van ${totaal} op de eerste plaats, ${drie} bij de eerste drie`);
for (const [k, naam, grenzen] of [[0, "score", [0.78, 0.8, 0.81, 0.82, 0.83, 0.84, 0.85, 0.86]], [1, "boven gemiddeld", [0.02, 0.03, 0.04, 0.05, 0.06, 0.07]], [2, "afwijkingen", [1.5, 2, 2.5, 3]]] as [number, string, number[]][])
  for (const g of grenzen) console.log(`${naam} ${g}: ${goed.filter((x) => x[k] >= g).length}/${goed.length} goed gevonden, ${fout.filter((x) => x[k] >= g).length} verkeerde erbij, ${los.filter((x) => x[k] >= g).length}/${los.length} losse vragen geven toch iets`);
if (drie / totaal < 0.8) process.exit(1);
