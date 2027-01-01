#!/usr/bin/env node
// Draait de Node-tests, vier bestanden tegelijk (met zes verliest een server onder druk soms de leiding) en de langste eerst, zodat er aan het eind niet één lange overblijft.
//   npm test                  alles
//   npm test -- lang          alleen de lange (LANG hieronder); GitHub zet beide groepen naast elkaar
//   npm test -- kort          al het andere; een nieuwe test hoort hier vanzelf bij
//   npm test -- test/x.test.ts …   alleen deze bestanden
import fs from "node:fs";
import path from "node:path";
import { run } from "node:test";
import { tap } from "node:test/reporters";
import { zetKlaar } from "./ts.mjs";

/** Tests die een hele cloud met echte servers opzetten en daar vooral op wachten (30 seconden of meer), de langste eerst. Ook wat een echte browser nodig heeft: die staat bij GitHub alleen bij deze groep klaar. */
const LANG = ["wisselen", "update", "patstelling", "proefdraaien", "extraserver", "cluster", "verdertoen", "nieuwesleutels", "verder", "overstappen", "overstap", "klantreis-cloud", "profiel", "eenbackup", "profieladres", "herstel", "terug", "mijn-cloud", "bevestigd", "bestandsverlies", "extra-backup", "eigenserver", "eigenopslag", "console", "reserve", "indelingen", "oefening", "oefening-opslag", "telefoon-cloud", "opslag-cloud", "opslagvanzelf-servers", "zonderderde-cloud", "webtaken-browser", "webtaken-venster"].map((n) => `test/${n}.test.ts`);

const keuze = process.argv.slice(2), alle = fs.readdirSync("test").filter((f) => f.endsWith(".test.ts")).sort().map((f) => `test/${f}`);
const weg = [...LANG, ...keuze.filter((k) => !["lang", "kort"].includes(k))].filter((f) => !fs.existsSync(f));
if (weg.length) { console.error(`Bestaat niet: ${weg.join(", ")}. Staat het in LANG (scripts/testen.mjs), pas die lijst dan aan.`); process.exit(1); }
const kort = alle.filter((f) => !LANG.includes(f));
const files = !keuze.length ? [...LANG, ...kort] : keuze.flatMap((k) => (k === "lang" ? LANG : k === "kort" ? kort : [k]));

const mislukt = [], start = Date.now();
await zetKlaar(["src", "test", "scripts"]);
process.env.EIGEN_ECHTHEID ??= "uit"; // de nagebootste registry's ondertekenen niets; test/echtheid.test.ts zet het weer aan
process.env.EIGEN_STIJLEN ??= "uit"; // niets ophalen bij de echte winkel met stijlen; test/stijlwinkel.test.ts maakt een eigen
process.env.EIGEN_CLAMD ??= "/bestaat/niet"; // ook waar ClamAV geïnstalleerd is haalt een proef niets op; test/virusscanner.test.ts heeft een nagebootste
process.env.EIGEN_BYTES ??= "weiger"; // geen kale bytes in een gedeelde tabel: op een cloud met een reserve kan dat niet (src/bytes.ts)
process.env.NODE_COMPILE_CACHE ??= path.resolve("node_modules/.cache/node");
const stroom = run({ files: files.map((f) => path.resolve(f)), concurrency: 4, execArgv: ["--import", path.resolve("scripts/ts.mjs")] });
stroom.on("test:fail", (t) => {
  if (t.todo !== undefined || t.skip !== undefined || t.details.error?.failureType === "subtestsFailed") return;
  mislukt.push(`${path.relative(".", t.file ?? "")}: ${t.name}\n    ${String(t.details.error?.cause?.message ?? t.details.error?.message ?? "").split("\n").slice(0, 6).join("\n    ")}`);
});
stroom.on("test:fail", (t) => { if (t.todo === undefined) process.exitCode = 1; });
const uit = stroom.compose(tap); uit.pipe(process.stdout);
uit.on("end", () => {
  console.log(`\n${files.length} bestanden in ${Math.round((Date.now() - start) / 1000)} seconden.`);
  if (mislukt.length) console.log(`\nMislukt (${mislukt.length}):\n${mislukt.map((m) => `  ${m}`).join("\n")}`);
});
