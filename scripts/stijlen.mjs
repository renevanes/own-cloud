/**
 * De stijlen los uitgeven (stijlen/, uitleg in stijlen/LEESMIJ.md). Gebruikt niets van buiten Node: in dezelfde taak is de sleutel van Eigen Cloud.
 *   node scripts/stijlen.mjs nagaan origin/main   kreeg elke gewijzigde stijl een hogere versie? (bij een voorstel)
 *   node scripts/stijlen.mjs pak <map>            elk pakket als één bestand, en de lijst → <map>/lijst.txt. Staat er een nu.json (wat er nu uit is), dan
 *                                                 mag een versie die al uit is niet anders zijn → <map>/nieuw.txt: de bestanden die erbij komen
 *   scripts/stijlen-uitgeven.sh                   ondertekenen en uitgeven
 *   node scripts/stijlen.mjs bundel <map>         de lijst met zijn handtekening → <map>/stijlen.json
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { KOP, leesMap, mappen, uitgegeven } from "../src/stijlen/pakket.ts";

const STIJLEN = process.env.STIJLEN_MAP || path.resolve(import.meta.dirname, "../stijlen"), [wat, arg] = process.argv.slice(2);
const mis = (tekst) => { console.error(tekst); process.exitCode = 1; };
/** Wat er in een lijst staat, per stijl. */
const uitLijst = (json) => new Map(JSON.parse(JSON.parse(json).lijst.slice(KOP.length)).map((u) => [u.stijl.id, u]));
const git = (...a) => execFileSync("git", a, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });

if (wat === "nagaan") {
  for (const id of mappen(STIJLEN)) {
    let was; try { was = JSON.parse(git("show", `${arg}:stijlen/${id}/stijl.json`)).versie; } catch { continue; } // een nieuwe stijl
    const { versie } = leesMap(STIJLEN, id).stijl, anders = git("diff", "--name-only", `${arg}...HEAD`, "--", `stijlen/${id}`).trim();
    if (anders && versie <= was) mis(`${id} is gewijzigd, maar heeft nog versie ${versie}. Zet versie hoger in stijlen/${id}/stijl.json, en bij "nieuw" in één zin wat er beter is.`);
  }
} else if (wat === "pak") {
  const nu = fs.existsSync(path.join(arg, "nu.json")) ? uitLijst(fs.readFileSync(path.join(arg, "nu.json"), "utf8")) : new Map(), lijst = [], nieuw = [];
  for (const id of mappen(STIJLEN)) {
    const { data, ...u } = uitgegeven(leesMap(STIJLEN, id)), was = nu.get(id); lijst.push(u);
    if (was && (was.stijl.versie > u.stijl.versie || (was.stijl.versie === u.stijl.versie && was.som !== u.som))) mis(`${id}: versie ${was.stijl.versie} is al uit en is anders dan deze. Zet versie hoger in stijlen/${id}/stijl.json.`);
    if (was?.som !== u.som) nieuw.push(u.bestand);
    fs.writeFileSync(path.join(arg, u.bestand), data);
  }
  fs.writeFileSync(path.join(arg, "lijst.txt"), KOP + JSON.stringify(lijst)); fs.writeFileSync(path.join(arg, "nieuw.txt"), nieuw.map((n) => `${n}\n`).join(""));
  console.log(lijst.map((u) => `${u.stijl.id} ${u.stijl.versie}${nieuw.includes(u.bestand) ? " (nieuw)" : ""}`).join("\n"));
} else if (wat === "bundel") {
  const lees = (f) => fs.readFileSync(path.join(arg, f)); fs.writeFileSync(path.join(arg, "stijlen.json"), JSON.stringify({ lijst: lees("lijst.txt").toString(), handtekening: lees("handtekening").toString("base64") }));
} else mis("Kies nagaan, pak of bundel");
